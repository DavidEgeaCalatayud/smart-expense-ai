import { getSharedMobileApiClient } from '../../api/client';

export interface BankConnection {
  id: string;
  bank: string;
  country: string;
  validUntil: string;
  expired: boolean;
  accounts: {
    id: string;
    lastFour: string | null;
    balance: {
      amount: string;
      currency: 'EUR';
      kind: 'ITAV' | 'CLAV' | 'ITBD' | 'CLBD';
      fetchedAt: string;
    } | null;
  }[];
}

export interface BankingView {
  mode: 'disabled' | 'sandbox' | 'production';
  connections: BankConnection[];
}

const base = '/api/v2/banking';

export const personalBanking = {
  status: () => getSharedMobileApiClient().request<BankingView>(base),
  banks: (country: string) => getSharedMobileApiClient().request<string[]>(`${base}/banks?country=${encodeURIComponent(country)}`),
  authorize: async (country: string, bank: string) => {
    const { url } = await getSharedMobileApiClient().request<{ url: string }>(`${base}/authorizations`, {
      method: 'POST', body: JSON.stringify({ country, bank, channel: 'mobile' }),
    });
    if (!url.startsWith('https://auth.enablebanking.com/')) throw new Error('Invalid authorization URL');
    return url;
  },
  refresh: (connectionId: string, accountId: string) => getSharedMobileApiClient().request<BankConnection>(
    `${base}/connections/${connectionId}/accounts/${accountId}/balance`, { method: 'POST' },
  ),
  disconnect: (id: string) => getSharedMobileApiClient().request<void>(`${base}/connections/${id}`, { method: 'DELETE' }),
};
