// Scoring shared by the fallback test suite and the LLM eval script.
import { isDeepStrictEqual } from 'node:util';
import type { ProductGroup } from '../products.js';
import type { ParsedReply, ReplyContext } from '../reply.js';
import type { PackSize } from '../text.js';
import products from './products.json' with { type: 'json' };
import replies from './replies.json' with { type: 'json' };

export interface ReplyCase {
  text: string;
  intent: ParsedReply['intent'];
  args?: Partial<ParsedReply['args']>;
  /** «holdout» cases were written after the fallback rules and never tuned on. */
  set?: 'holdout';
}
export interface ProductCase {
  titles: string[];
  same: boolean;
  packSize?: PackSize;
  set?: 'holdout';
}

export const replyContext = replies.context as ReplyContext;
export const replyCases = replies.cases as ReplyCase[];
export const productCases = products.cases as ProductCase[];

/** Intent must match; every arg the case lists must match exactly (extra args are fine). */
export const replyOk = (c: ReplyCase, got: ParsedReply) =>
  got.intent === c.intent &&
  Object.entries(c.args ?? {}).every(([k, v]) => isDeepStrictEqual(got.args[k as keyof ParsedReply['args']], v));

export function productOk(c: ProductCase, groups: ProductGroup[]): boolean {
  const groupOf = (t: string) => groups.findIndex((g) => g.members.includes(t.trim()));
  const ids = c.titles.map(groupOf);
  if (ids.includes(-1)) return false;
  if (!c.same) return new Set(ids).size === ids.length;
  if (new Set(ids).size !== 1) return false;
  return !c.packSize || isDeepStrictEqual(groups[ids[0]].packSize, c.packSize);
}

export async function score<C>(cases: C[], run: (c: C) => Promise<boolean>) {
  const failed: C[] = [];
  for (const c of cases) if (!(await run(c))) failed.push(c);
  return { accuracy: (cases.length - failed.length) / cases.length, failed };
}
