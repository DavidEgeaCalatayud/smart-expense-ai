import type { BankingView, BankConnection } from './personalBanking';

// A new in-memory ledger for each opening of the demo. This module has no
// transport, credential or database dependencies.
export function createBankingDemo() {
  const institutions = ['Banco Horizonte', 'Caja del Mar', 'Banco Cumbre'];
  const build = (country: string, bank: string): BankConnection => {
    const index = institutions.indexOf(bank);
    return {
      id: country + '-' + index, bank, country, expired: false,
      validUntil: new Date(Date.now() + 90 * 86400000).toISOString(),
      accounts: [{ id: 'principal', lastFour: ['4821', '7015', '3169'][index]!, balance: null }],
    };
  };
  let rows = [build('ES', institutions[0]!)];
  const refresh = async (id: string, accountId: string): Promise<BankConnection> => {
    const row = rows.find((item) => item.id === id);
    if (!row || row.accounts[0]?.id !== accountId) throw new Error('Cuenta desconocida');
    const amount = ['1250.40', '824.75', '310.00'][institutions.indexOf(row.bank)]!;
    const updated: BankConnection = {
      ...row, accounts: [{ ...row.accounts[0], balance: {
        amount, kind: 'ITAV', currency: 'EUR', fetchedAt: new Date().toISOString(),
      } }],
    };
    rows = rows.map((item) => item.id === id ? updated : item);
    return updated;
  };
  return {
    status: async (): Promise<BankingView> => ({ mode: 'sandbox', connections: [...rows] }),
    banks: async (country: string) => institutions.filter((bank) =>
      !rows.some((item) => item.country === country && item.bank === bank)),
    authorize: async (country: string, bank: string) => {
      if (institutions.includes(bank) && !rows.some((item) => item.bank === bank && item.country === country)) {
        rows = [...rows, build(country, bank)];
      }
    },
    refresh,
    disconnect: async (id: string) => { rows = rows.filter((item) => item.id !== id); },
  };
}
