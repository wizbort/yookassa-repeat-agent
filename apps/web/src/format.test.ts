import { describe, expect, it } from 'vitest';
import { rub, typo } from './format';

const NB = ' ';
describe('Russian typography', () => {
  it('keeps money and thousands together', () => {
    expect(rub(547000)).toBe(`5${NB}470${NB}₽`);
    expect(typo('Итого 5 470 ₽ за 10 л')).toBe(`Итого 5${NB}470${NB}₽ за${NB}10${NB}л`);
  });
  it('glues dashes and short words', () => {
    expect(typo('Сумма выше — не списываем в этот раз')).toBe(`Сумма выше${NB}— не${NB}списываем в${NB}этот раз`);
  });
});
