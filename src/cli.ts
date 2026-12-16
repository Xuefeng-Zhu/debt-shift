import { loadConfig } from './core/config.js';
import { readLedger } from './core/ledger.js';

async function main() {
  const [, , command, flag] = process.argv;
  if (command === 'status') {
    const ledger = readLedger('state/ledger.json');
    if (!ledger) return console.log('No saved night');
    const counts: Record<string, number> = {};
    for (const entry of Object.values(ledger.issues)) {
      if (entry.nightId === ledger.nightId) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    }
    return console.log(JSON.stringify({ nightId: ledger.nightId, counts }));
  }
  if (!['night', 'report'].includes(command ?? '') || (flag && flag !== '--resume')) {
    throw new Error('Expected night [--resume], report or status');
  }
  const shutdown = new AbortController();
  process.once('SIGTERM', () => shutdown.abort(new Error('Night interrupted')));
  const { runNight } = await import('./workflows/night.js');
  await runNight(loadConfig(), command === 'report' ? 'report' : flag ? 'resume' : 'night', shutdown.signal);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Night failed');
  process.exitCode = 1;
});
