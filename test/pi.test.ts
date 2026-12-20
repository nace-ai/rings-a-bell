import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temp = mkdtempSync(join(tmpdir(), 'rab-'));
after(() => rmSync(temp, { recursive: true, force: true }));
process.env.DREX_API_KEY = 'test';
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const { build, clean } = await import('../src/card.ts');
const { refresh, FORMAT } = await import('../src/ledger.ts');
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
    line({ type: 'message', message: { role: 'toolResult', toolCallId: 't2', toolName: 'bash', isError: true, content: [{ type: 'text', text: 'FAILED OUTPUT\nmore' }] } }),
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
    assert.doesNotMatch(s, /SECRET THOUGHT|TOOL OUTPUT|FAILED OUTPUT|sk-abc123/);
  }
  assert.match(b.card, /^2026-12-01 to 2026-12-02 · \/repo · 1 requests/);
  assert.match(b.card, /Edited: src\/a\.ts/);
  assert.match(b.card, /Last answer: Fixed it\./);
  assert.match(b.digest, /L3 user: Fix the upload test/);
  assert.match(b.digest, /L4 → edit: \/repo\/src\/a\.ts ⇒ ok L5/);
  assert.match(b.digest, /L4 → bash: npm test ⇒ error L6 [\d.]+ KB\n/);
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

test('ledger: an entry from an older format is rebuilt, so old digests that quoted failed output are replaced', async () => {
  const root = join(temp, 'stale', 'sessions'), ledger = join(temp, 'stale', 'ledger');
  session(join(root, '--repo--'), 'old', '/repo', 'first');
  const [entry] = await refresh(root, ledger);
  writeFileSync(join(ledger, 'old.json'), JSON.stringify({ ...entry, format: 1 }));
  writeFileSync(entry.digest, 'L6 → bash: npm test ⇒ error L6: FAILED OUTPUT');
  const [again] = await refresh(root, ledger);
  assert.equal(again.format, FORMAT);
  assert.doesNotMatch(readFileSync(again.digest, 'utf8'), /FAILED OUTPUT/);
});

test('redaction: common secret shapes go, ordinary words stay', () => {
  const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----';
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
  const got = clean(`a ${pem} b AKIAIOSFODNN7EXAMPLE c ${jwt} d https://bob:hunter2@example.com/x e Authorization: Bearer abc.def ` +
    'f password=hunter3 g ghp_0123456789abcdef h task-runner sk-live-123', 2000);
  assert.doesNotMatch(got, /b3BlbnNz|AKIAIOSFODNN7|eyJhbGci|hunter2|hunter3|abc\.def|ghp_0123|sk-live/);
  assert.match(got, /https:\/\/bob:\[redacted\]@example\.com\/x/);
  assert.match(got, /task-runner/);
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

/** A fresh extension with a fake Drex, and the context its tool sees. */
function harness(root: string, cwd: string, score: (card: string) => number, ui: any = {}) {
  const d = drex(score);
  globalThis.fetch = d.fetch;
  let tool: any;
  extension.default({ on() {}, registerCommand() {}, registerTool(t: any) { tool = t; } } as any);
  const ctx: any = { cwd, hasUI: !!ui.confirm, ui: { setStatus() {}, ...ui },
    sessionManager: { getSessionDir: () => join(root, '--repo--'), getSessionFile: () => join(root, '--repo--', 'mine.jsonl') } };
  const ask = (request: string, scope?: string) => tool.execute('x', { request, scope }, undefined, undefined, ctx);
  return { ask, bodies: d.bodies, ctx };
}

test('tool: this session left out, project scope by directory, digests and raw paths returned', async () => {
  const root = join(temp, 'agent', 'sessions');
  session(join(root, '--repo--'), 'mine', '/repo', 'current work');
  session(join(root, '--repo--'), 'old', '/repo/pkg', 'the upload test fix');
  session(join(root, '--elsewhere--'), 'far', '/elsewhere', 'upload test elsewhere');
  const { ask } = harness(root, '/repo', (c) => (c.includes('upload') ? 0.95 : 0.2), { confirm: async () => true });
  const project = await ask('upload test');
  assert.equal(project.details.sessions, 1);
  const text = project.content[0].text;
  assert.match(text, /1 past session looks relevant/);
  assert.match(text, /look first: digest lines 1–\d+ \(raw L3–L7\)/);
  assert.match(text, new RegExp(`digest: ${join(temp, 'agent', 'rings-a-bell', 'old.md')}`));
  assert.match(text, /raw: .*old\.jsonl/);
  const all = await ask('upload test', 'all');
  assert.equal(all.details.sessions, 2);
  assert.doesNotMatch(all.content[0].text, /mine/);
  globalThis.fetch = drex(() => 0.1).fetch;
  const none = await ask('nothing');
  assert.match(none.content[0].text, /No past session looks relevant .*Try scope "all".*rg -l/);
});

test('privacy: a lookup sends cards and digest parts, never thinking or tool output, failed or not', async () => {
  const root = join(temp, 'sent', 'sessions');
  session(join(root, '--repo--'), 'old', '/repo', 'the upload test fix');
  const { ask, bodies } = harness(root, '/repo', (c) => (c.includes('upload') ? 0.95 : 0.2));
  await ask('upload test');
  assert.equal(bodies.length, 2); // stage 1, the cards; stage 2, the parts
  assert.match(JSON.stringify(bodies[1]), /L4 → bash: npm test ⇒ error L6/);
  for (const body of bodies) assert.doesNotMatch(JSON.stringify(body), /SECRET THOUGHT|TOOL OUTPUT|FAILED OUTPUT|sk-abc123/);
});

test('privacy: project scope never leaves the project, and nothing is sent when it is empty', async () => {
  const root = join(temp, 'scoped', 'sessions');
  session(join(root, '--elsewhere--'), 'far', '/elsewhere', 'upload test elsewhere');
  for (const scope of [undefined, 'project']) {
    const { ask, bodies } = harness(root, '/new', () => 0.9);
    const got = await ask('upload test', scope);
    assert.equal(got.details.sessions, 0);
    assert.equal(bodies.length, 0);
    assert.match(got.content[0].text, /nothing was sent to Drex. To search other projects, call past_sessions with scope "all"; the user is asked first/);
  }
});

test('privacy: scope "all" needs the user: asked once a session, refused without a UI, allowed by the variable', async () => {
  const root = join(temp, 'consent', 'sessions');
  session(join(root, '--repo--'), 'here', '/repo', 'upload test here');
  session(join(root, '--elsewhere--'), 'far', '/elsewhere', 'upload test elsewhere');
  const sentFar = (bodies: any[]) => bodies.some((b) => JSON.stringify(b).includes('/elsewhere'));

  const headless = harness(root, '/repo', () => 0.9);
  const refused = await headless.ask('upload test', 'all');
  assert.equal(refused.details.sessions, 1);
  assert.match(refused.content[0].text, /^The user has not allowed searching other projects/);
  assert.ok(!sentFar(headless.bodies));

  let asked = 0;
  const no = harness(root, '/repo', () => 0.9, { confirm: async () => { asked++; return false; } });
  await no.ask('upload test', 'all');
  const again = await no.ask('upload test', 'all');
  assert.equal(asked, 1);
  assert.ok(!sentFar(no.bodies));
  assert.doesNotMatch(again.content[0].text, /scope "all"/); // not offered again after a no

  const yes = harness(root, '/repo', () => 0.9, { confirm: async () => { asked++; return true; } });
  assert.equal((await yes.ask('upload test', 'all')).details.sessions, 2);
  assert.equal((await yes.ask('upload test', 'all')).details.sessions, 2);
  assert.equal(asked, 2);
  assert.ok(sentFar(yes.bodies));

  process.env.RINGS_A_BELL_ALL_PROJECTS = '1';
  try {
    const always = harness(root, '/repo', () => 0.9);
    assert.equal((await always.ask('upload test', 'all')).details.sessions, 2);
  } finally { delete process.env.RINGS_A_BELL_ALL_PROJECTS; }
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
