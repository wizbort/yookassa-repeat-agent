import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MandateCard } from './MandateCard';
import { initialMandates } from '../mockData';
import { rub } from '../format';
import { cleanRows } from '../mock';
import type { MandateView } from '../api';

afterEach(cleanup);

const active = () => initialMandates()[0];

function setup(mandate: MandateView = active()) {
  const client = {
    orderAction: vi.fn().mockResolvedValue({ order: {}, mandate, message: 'Готово от агента' }),
    mandate: vi.fn().mockResolvedValue({ ...mandate, status: 'cancelled', nextOrder: null }),
  };
  const onChange = vi.fn();
  render(<MandateCard mandate={mandate} onChange={onChange} client={client} />);
  return { client, onChange };
}

describe('MandateCard reminder actions', () => {
  it.each([
    [/^Подтвердить 4\s770\s₽$/, 'confirm'],
    ['Раньше', 'earlier'],
    ['Пропустить', 'skip'],
  ])('%s sends %s for the next order', async (label, action) => {
    const { client, onChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(client.orderAction).toHaveBeenCalledWith('order_next_anna', action, undefined));
    expect((await screen.findByRole('status')).textContent?.replace(/\u00a0/g, ' ')).toBe('Готово от агента');
    expect(onChange).toHaveBeenCalled();
  });

  it('«Перенести» asks for how long and sends the days', async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Перенести' }));
    fireEvent.click(screen.getByRole('button', { name: 'на 7 дней' }));
    await waitFor(() => expect(client.orderAction).toHaveBeenCalledWith('order_next_anna', 'postpone', 7));
  });

  it('«Отменить» needs a second confirmation before cancelling the mandate', async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Ещё' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Отменить поручение' }));
    expect(client.mandate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Да, отменить' }));
    await waitFor(() => expect(client.mandate).toHaveBeenCalledWith('mandate_hvost_anna', 'cancel'));
  });

  it('«Поправить корзину» saves edited quantities', async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Ещё' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Поправить корзину' }));
    fireEvent.click(screen.getByRole('button', { name: /Больше: Наполнитель/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(client.mandate).toHaveBeenCalledWith('mandate_hvost_anna', 'edit', {
        items: [
          { productId: 'shop_hvost_RC-URI-2', qty: 1 },
          { productId: 'shop_hvost_LITTER-10', qty: 3 },
        ],
      }),
    );
  });

  it('a proposed mandate offers only accept / decline', () => {
    setup(initialMandates()[1]);
    expect(screen.getByRole('button', { name: 'Создать поручение' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Подтвердить/ })).toBeNull();
  });
});

describe('budget display', () => {
  it('shows per-order and per-month budget and month spend', () => {
    setup();
    const text = screen.getByTestId('budget').textContent!;
    expect(text).toContain(`до ${rub(600000)} за раз`);
    expect(text).toContain(`${rub(1200000)} в месяц`);
    expect(text).toContain(`списано ${rub(0)} из ${rub(1200000)}`);
    expect(text).not.toContain('выходит за бюджет');
  });

  it('warns when the next order is over the per-order budget', () => {
    setup({ ...active(), budgetPerOrder: 300000 });
    expect(within(screen.getByTestId('budget')).getByText(/выходит за бюджет/)).toBeTruthy();
  });

  it('warns when the month budget would be exceeded', () => {
    setup({ ...active(), monthSpent: 800000 }); // 8 000 + 4 770 > 12 000
    expect(screen.getByTestId('budget').textContent).toContain('выходит за бюджет');
  });
});

describe('format and catalog cleanup', () => {
  it('formats kopecks as rubles', () => {
    expect(rub(547000)).toBe('5 470 ₽');
    expect(rub(6250)).toBe('62,5 ₽');
  });

  it('extracts price, pack size and warnings from a messy price list', () => {
    const { products, warnings } = cleanRows('s', [
      { Наименование: 'наполнитель 10л', Цена: '890 руб' },
      { Наименование: 'Корм 1,5 кг', Цена: '1 950,00' },
      { Наименование: 'Когтеточка', Цена: '' },
    ]);
    expect(products.map((p) => [p.price, p.packSize])).toEqual([
      [89000, { value: 10, unit: 'l' }],
      [195000, { value: 1.5, unit: 'kg' }],
    ]);
    expect(warnings[0].message).toMatch(/нет цены/);
  });
});
