import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Inbox } from './Inbox';
import type { InboxMessage } from '../api';

afterEach(cleanup);

const msg: InboxMessage = {
  id: 'm1',
  at: '2026-12-06T09:00:00.000Z',
  text: '«Хвост и Миска»: как запасы?',
  buttons: [[{ text: 'Подтверждаю', data: 'confirm:o1' }], [{ text: 'Раньше', data: 'earlier:o1' }]],
  orderId: 'o1',
  shopId: 's1',
};

function setup() {
  const client = {
    getInbox: vi.fn().mockResolvedValue([msg]),
    pressButton: vi.fn().mockResolvedValue({ message: 'Списали 5 470 ₽' }),
    reply: vi.fn().mockResolvedValue({ message: 'Перенесли на субботу' }),
  };
  const onAction = vi.fn();
  render(<Inbox client={client} onAction={onAction} />);
  return { client, onAction };
}

describe('Inbox (bot messages on the web)', () => {
  it('a button sends its callback data and shows the agent answer', async () => {
    const { client, onAction } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Подтверждаю' }));
    await waitFor(() => expect(client.pressButton).toHaveBeenCalledWith('confirm:o1'));
    expect((await screen.findByRole('status')).textContent?.replace(/\u00a0/g, ' ')).toBe('Списали 5 470 ₽');
    expect(onAction).toHaveBeenCalled();
  });

  it('free text goes to reply', async () => {
    const { client } = setup();
    await screen.findByText(/как запасы/);
    fireEvent.change(screen.getByLabelText('Ответ агенту'), { target: { value: 'привезите в субботу' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(client.reply).toHaveBeenCalledWith('привезите в субботу'));
  });
});
