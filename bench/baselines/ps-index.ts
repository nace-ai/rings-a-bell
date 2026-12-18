// Build pi-sessions' own index over the frozen haystack (PI_CODING_AGENT_DIR points at it).
import { rebuildSessionIndex } from './ps-src/shared/session-index/recovery.ts';
const t = performance.now();
const r = await rebuildSessionIndex({ indexPath: process.argv[2] });
console.log(JSON.stringify({ ms: Math.round(performance.now() - t), ...r }).slice(0, 500));
