// Records real LLM outputs from a live run (its ai_cache table) as demo fixtures:
//   node src/demo-fixtures/record.ts <db with ai_cache> src/demo-fixtures/ai.json <model name>
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { demoAiInputs } from './inputs.ts';
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const key = (kind: string, input: unknown) => createHash('sha256').update(kind + JSON.stringify(input)).digest('hex');
const get = (kind: string, input: unknown) => {
  const row = db.prepare('SELECT value, created_at FROM ai_cache WHERE key = ?').get(key(kind, input)) as { value: string; created_at: string } | undefined;
  return row ? { result: JSON.parse(row.value), recordedAt: row.created_at } : null;
};
const inputs = demoAiInputs((titles) => get('normalizeProducts', titles)?.result ?? null);
const fixtures = inputs.map(({ kind, input }) => ({ kind, input, ...get(kind, input) }));
const missing = fixtures.filter((f) => !('result' in f) || f.result === undefined);
if (missing.length) throw new Error('missing: ' + missing.map((m) => m.kind).join(','));
writeFileSync(process.argv[3], JSON.stringify({ note: `Записано с реального прогона LLM ${process.argv[4]} (${fixtures[0]?.recordedAt?.slice(0, 10)}); в DEMO_MODE подаётся вместо живого вызова для образцов прайса веб-демо.`, model: process.argv[4], fixtures }, null, 2) + '\n');
console.log(fixtures.map((f) => `${f.kind} ${f.recordedAt}`).join('\n'));
