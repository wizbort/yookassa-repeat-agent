import type { Kopecks, PackSize } from './api';
import type { BuyerContact } from '@regulyar/core';

/** Works for both `{email?, phone?}` and the `{email} | {phone}` union. */
export const contactText = (c: BuyerContact) => (c as { email?: string }).email ?? (c as { phone?: string }).phone ?? '';

const rubFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

/** 547000 → "5 470 ₽" (kopecks shown only when non-zero). */
export const rub = (k: Kopecks) => `${rubFmt.format(k / 100)} ₽`;

export const date = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export const days = (n: number) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;

const UNIT: Record<PackSize['unit'], string> = { kg: 'кг', g: 'г', l: 'л', pcs: 'шт' };
export const pack = (p: PackSize | null) => (p ? `${rubFmt.format(p.value)} ${UNIT[p.unit]}` : '');

export const unitLabel = (u: PackSize['unit']) => UNIT[u];

const NB = ' ';
/**
 * Russian typesetting for free text: «3 000», «5 470 ₽», «10 л», «— » glued to the previous word,
 * one- and two-letter words (в, на, до…) glued to the next one.
 */
export function typo(s: string): string {
  return s
    .replace(/(\d) (?=\d{3}(?!\d))/g, `$1${NB}`)
    .replace(/(\d) (?=(?:₽|%|л|мл|кг|г|шт|дн|дней|дня|день|недел[иья]|ч|мин|с)(?![а-яё]))/gi, `$1${NB}`)
    .replace(/ (?=[—–] )/g, NB)
    .replace(/(?<=^|[\s(«"])([а-яё]{1,2}) /gi, `$1${NB}`);
}
