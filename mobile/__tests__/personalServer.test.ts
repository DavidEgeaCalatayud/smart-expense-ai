import * as SecureStore from 'expo-secure-store';
import { fetchWithTimeout } from '../src/api/fetchWithTimeout';
import { parsePersonalServer, readPersonalServer, selectPersonalServer } from '../src/api/personalServer';

jest.mock('../src/api/fetchWithTimeout', () => ({ fetchWithTimeout: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItem: jest.fn(), getItemAsync: jest.fn(), setItemAsync: jest.fn(),
}));

const stage = 'https://smart-expense-free.onrender.com';
const own = 'https://gastos.example.org';
const endpoint = own + '/api/v2/banking';
const fetchMock = jest.mocked(fetchWithTimeout);

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
});

it('accepts a single canonical HTTPS origin', () => {
  expect(parsePersonalServer('  HTTPS://Gastos.example.ORG:443/  ')).toBe(own);
  expect(parsePersonalServer('https://192.168.1.25:8443')).toBe('https://192.168.1.25:8443');
  jest.mocked(SecureStore.getItem).mockReturnValueOnce(null).mockReturnValueOnce(own);
  expect(readPersonalServer()).toBeNull();
  expect(readPersonalServer()).toBe(own);
});

it.each(['http://host.example', own + '?key=123', own + '#go', own + '/api', 'https://user:pass@host.example',
  'https://example.org%2fother', 'https://0177.0.0.1', own + ':65536', 'https://example..org', own + '\\evil.com',
])('rejects invalid origin %s', (value) => {
  expect(() => parsePersonalServer(value)).toThrow('HTTPS');
});

it('blocks changing servers while a credential or local wipe marker remains', async () => {
  for (const suffix of ['access-token', 'refresh-token', 'auth-user', 'local-wipe-required']) {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) =>
      key.endsWith(suffix) ? JSON.stringify({ id: '1', email: 'demo', displayName: 'Demo' }) : null);
    await expect(selectPersonalServer(own)).rejects.toThrow('sesión anterior');
  }
  expect(fetchMock).not.toHaveBeenCalled();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});

it('probes the private endpoint without tokens and stores the origin for next launch', async () => {
  fetchMock.mockResolvedValue({ status: 401, headers: new Headers({ 'Content-Type': 'application/json' }), url: endpoint } as Response);
  await expect(selectPersonalServer(own + '/')).resolves.toBe(own);
  expect(fetchMock).toHaveBeenCalledWith(endpoint, {
    headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error',
  });
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('smart-expense-ai.personal-origin', own, expect.anything());
});

it('refuses redirects, missing or unprotected APIs and public servers passed as private', async () => {
  for (const [status, url] of [[404, endpoint], [401, 'https://other.example'], [200, endpoint]]) {
    fetchMock.mockResolvedValue({ status, headers: new Headers({ 'Content-Type': 'application/json' }), url } as Response);
    await expect(selectPersonalServer(own)).rejects.toThrow('API bancaria');
  }
  await expect(selectPersonalServer(stage)).rejects.toThrow('datos ficticios');
  await expect(selectPersonalServer(own, true)).rejects.toThrow('datos ficticios');
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  await expect(selectPersonalServer(stage, true)).resolves.toBe(stage);
});
