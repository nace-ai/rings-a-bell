// pi-sessions' own session_search ranking (v0.25.1), over its index of the frozen haystack.
// stdin: JSONL {qid, query}; stdout: JSONL {qid, ranked: [session file paths], ms}
import { readFileSync } from 'node:fs';
import { openIndexDatabase } from './ps-src/shared/session-index/schema.ts';
import { searchSessions } from './ps-src/shared/session-index/search.ts';
const db = openIndexDatabase(process.argv[2], { create: false, mode: 'read' });
for (const line of readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
  const { qid, query } = JSON.parse(line);
  const t = performance.now();
  let ranked: string[] = [], error: string | undefined;
  try { ranked = searchSessions(db, { query, limit: 300 } as any).map((r) => r.sessionPath); } catch (e) { error = String(e); }
  console.log(JSON.stringify({ qid, ranked, ms: Math.round(performance.now() - t), error }));
}
