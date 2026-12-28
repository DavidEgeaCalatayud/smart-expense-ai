import { getSharedMobileApiClient } from '../src/api/client';
import { personalBanking } from '../src/features/money/personalBanking';

jest.mock('../src/api/client', () => ({ getSharedMobileApiClient: jest.fn() }));

const request = jest.fn();

beforeEach(() => {
  request.mockReset();
  (getSharedMobileApiClient as jest.Mock).mockReturnValue({ request });
});

it('uses the authenticated API and only requests a balance after an explicit refresh', async () => {
  await personalBanking.status();
  await personalBanking.banks('ES');
  expect(request.mock.calls).toEqual([['/api/v2/banking'], ['/api/v2/banking/banks?country=ES']]);
  await personalBanking.refresh('bank-id', 'account-id');
  expect(request).toHaveBeenLastCalledWith('/api/v2/banking/connections/bank-id/accounts/account-id/balance', { method: 'POST' });
  await personalBanking.disconnect('bank-id');
  expect(request).toHaveBeenLastCalledWith('/api/v2/banking/connections/bank-id', { method: 'DELETE' });
});

it('opens only the provider authorization host and requests a mobile return', async () => {
  const url = 'https://auth.enablebanking.com/ais/start?sessionid=fake';
  request.mockResolvedValueOnce({ url });
  await expect(personalBanking.authorize('ES', 'Banco')).resolves.toBe(url);
  expect(request).toHaveBeenCalledWith('/api/v2/banking/authorizations', {
    method: 'POST', body: JSON.stringify({ country: 'ES', bank: 'Banco', channel: 'mobile' }),
  });
  for (const invalid of ['http://auth.enablebanking.com/', 'https://auth.enablebanking.com.other.test/', 'intent://other']) {
    request.mockResolvedValueOnce({ url: invalid });
    await expect(personalBanking.authorize('ES', 'Banco')).rejects.toThrow();
  }
});
