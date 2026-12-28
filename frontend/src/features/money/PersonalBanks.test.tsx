import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PersonalBanks } from './PersonalBanks';

afterEach(() => vi.unstubAllGlobals());

const account = { id: 'account', lastFour: '1234', balance: null };
const connection = {
  id: 'link', bank: 'Banco de prueba', country: 'ES', validUntil: '2031-02-01T10:00:00Z',
  expired: false, accounts: [account],
};

it('hides the panel for users without access', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ mode: 'disabled', connections: [] }));
  vi.stubGlobal('fetch', fetch);
  const { container } = render(<PersonalBanks />);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect(container).toBeEmptyDOMElement();
});

it('loads the bank list on demand and refuses a foreign redirect', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ mode: 'sandbox', connections: [] }))
    .mockResolvedValueOnce(Response.json(['Banco de prueba']))
    .mockResolvedValueOnce(Response.json({ url: 'https://auth.enablebanking.com.other.test/' }));
  vi.stubGlobal('fetch', fetch);
  render(<PersonalBanks />);
  fireEvent.click(await screen.findByText('Conectar banco'));
  await screen.findByText('Banco de prueba');
  fireEvent.change(screen.getByLabelText('Entidad'), { target: { value: 'Banco de prueba' } });
  fireEvent.click(screen.getByText('Continuar con Enable Banking'));
  await screen.findByRole('alert');
  expect(fetch.mock.calls[2][1].body).toBe(JSON.stringify({ country: 'ES', bank: 'Banco de prueba', channel: 'web' }));
});

it('displays the exact last reading and requests confirmation before disconnecting', async () => {
  const balance = { amount: '-12.30', currency: 'EUR', kind: 'ITAV', fetchedAt: '2026-01-02T10:30:00Z' };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ mode: 'production', connections: [connection] }))
    .mockResolvedValueOnce(Response.json({ ...connection, accounts: [{ ...account, balance }] }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  render(<PersonalBanks />);
  await screen.findByText('Cuenta •••• 1234');
  expect(fetch).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Consultar saldo'));
  await screen.findByText('-12,30 €');
  expect(fetch.mock.calls[1][0]).toMatch(/banking\/connections\/link\/accounts\/account\/balance$/);
  fireEvent.click(screen.getByText('Desconectar banco'));
  expect(fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Desconectar' }));
  await waitFor(() => expect(screen.queryByText('Cuenta •••• 1234')).toBeNull());
  expect(fetch.mock.calls[2][1].method).toBe('DELETE');
});
