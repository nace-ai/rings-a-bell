// pi-hermes-memory's own session index and session_search (v0.13.0, legacy variant: the default).
// index: node hm.ts index <sessionsDir>; search: stdin JSONL {qid, query} -> JSONL {qid, ranked: [session ids], ms}
import { readFileSync } from 'node:fs';
import { DatabaseManager } from './hm-src/store/db.ts';
import { indexAllSessions } from './hm-src/store/session-indexer.ts';
import { searchSessions } from './hm-src/store/session-search.ts';
const db = new DatabaseManager(new URL('./hm-db', import.meta.url).pathname);
if (process.argv[2] === 'index') {
  const t = performance.now();
  const r = indexAllSessions(db, process.argv[3]);
  console.log(JSON.stringify({ ms: Math.round(performance.now() - t), ...r, errors: r.errors?.length }).slice(0, 400));
} else {
  for (const line of readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
    const { qid, query } = JSON.parse(line);
    const t = performance.now();
    let ranked: string[] = [], error: string | undefined;
    try {
      const rows = searchSessions(db, query, { limit: 20 }) as any[]; // the tool allows at most 20
      ranked = [...new Set(rows.map((r) => r.sessionId ?? r.session_id))];
    } catch (e) { error = String(e); }
    console.log(JSON.stringify({ qid, ranked, ms: Math.round(performance.now() - t), error }));
  }
}
