import { describe, expect, it } from 'vitest';
import { newCalls } from './Tour';
import type { McpCall } from '../api';

const c = (tool: string): McpCall => ({ at: 't', tool, status: 'ok', amount: null, args: '', real: true });
const key = (x: McpCall) => `${x.at}|${x.tool}|${x.status}|${x.args}|${x.amount}`;

describe('newCalls', () => {
  it('finds calls newer than the snapshot, even with identical keys', () => {
    const A = c('get_receipts');
    const B = c('create_payment');
    expect(newCalls([A, A, B], [A, B].map(key))).toHaveLength(1);
    expect(newCalls([A, B], [A, B].map(key))).toHaveLength(0);
    expect(newCalls([c('create_refund'), A, B], [A, B].map(key))).toHaveLength(1);
    expect(newCalls([A, B], [])).toHaveLength(2);
  });
});
