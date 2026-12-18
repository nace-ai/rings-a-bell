/** Step 0: a frozen copy of your pi sessions (cloned where the disk allows), so nothing written while the bench runs
 * leaks into it, and the keys pi needs to run its agent there. The session running this, if any, is left out.
 * Usage: node bench/freeze.ts */
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { places } from '../pi/index.ts';
import { sessions } from '../src/ledger.ts';
import { AGENT, SESSIONS } from './common.ts';

if (existsSync(SESSIONS)) throw new Error(`${SESSIONS} exists already; delete it to freeze again`);
const { root } = places('');
const agentDir = (process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent')).replace(/^~(?=$|\/)/, homedir());
let n = 0;
for (const f of sessions(root)) {
  if (f.path === process.env.PI_SESSION_FILE) continue;
  const to = join(SESSIONS, relative(root, f.path));
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(f.path, to, constants.COPYFILE_FICLONE);
  n++;
}
for (const name of ['auth.json', 'models.json']) {
  if (!existsSync(join(agentDir, name))) continue;
  copyFileSync(join(agentDir, name), join(AGENT, name));
  chmodSync(join(AGENT, name), 0o600);
}
writeFileSync(join(AGENT, 'frozen.json'), JSON.stringify({ from: root, at: new Date().toISOString(), sessions: n }, null, 2));
console.log(`${n} sessions frozen into ${SESSIONS}`);
