/** The ledger: per session, a JSON entry (where the raw file is, its card) and a digest, kept beside pi's agent dir.
 * An entry is stale when its session file's size or mtime moved; a refresh rebuilds only those. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { build } from './card.ts';

/** Bump when the card or digest format changes: every entry is then rebuilt. 2: failed tool output no longer quoted. */
export const FORMAT = 2;

export interface Entry {
  format: number;
  key: string;
  path: string;
  size: number;
  mtimeMs: number;
  id: string;
  cwd: string;
  name?: string;
  started: string;
  ended: string;
  requests: number;
  card: string;
  digest: string;
}

/** Session files under the root, and one level down (pi groups them by working directory). */
export function sessions(root: string): { path: string; size: number; mtimeMs: number }[] {
  const out: { path: string; size: number; mtimeMs: number }[] = [];
  const visit = (dir: string, depth: number) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      const path = join(dir, name);
      if (name.endsWith('.jsonl')) {
        try { const s = statSync(path); out.push({ path, size: s.size, mtimeMs: s.mtimeMs }); } catch {}
      } else if (depth === 0) visit(path, 1);
    }
  };
  visit(root, 0);
  return out;
}

function put(path: string, data: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path); // another pi may build the same entry; whole files only, last one wins
}

export async function update(file: { path: string; size: number; mtimeMs: number }, ledger: string): Promise<Entry | undefined> {
  const key = basename(file.path, '.jsonl');
  const at = join(ledger, key + '.json');
  try {
    const old: Entry = JSON.parse(readFileSync(at, 'utf8'));
    if (old.format === FORMAT && old.size === file.size && old.mtimeMs === file.mtimeMs) return old;
  } catch {}
  const built = await build(file.path).catch(() => undefined);
  if (!built) return;
  mkdirSync(ledger, { recursive: true, mode: 0o700 });
  const { digest, ...rest } = built;
  const entry: Entry = { format: FORMAT, key, path: file.path, size: file.size, mtimeMs: file.mtimeMs, ...rest, digest: join(ledger, key + '.md') };
  put(entry.digest, digest);
  put(at, JSON.stringify(entry));
  return entry;
}

/** Every session under the root, its entry rebuilt if stale. Entries whose session file is gone are deleted, so a
 * session removed from pi leaves no copy here. */
export async function refresh(root: string, ledger: string, onProgress?: (done: number, total: number) => void): Promise<Entry[]> {
  const files = sessions(root);
  const out: Entry[] = [];
  for (const [i, f] of files.entries()) {
    const e = await update(f, ledger);
    if (e) out.push(e);
    onProgress?.(i + 1, files.length);
  }
  let names: string[] = [];
  try { names = readdirSync(ledger); } catch {}
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      const e: Entry = JSON.parse(readFileSync(join(ledger, name), 'utf8'));
      if (!existsSync(e.path)) for (const end of ['.md', '.json']) rmSync(join(ledger, name.slice(0, -5) + end), { force: true });
    } catch {}
  }
  return out;
}
