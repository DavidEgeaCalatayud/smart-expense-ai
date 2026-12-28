import { createElement } from 'react';
import { Alert, AppState, Linking, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { money } from '../src/features/home/financialFormat';
import { PersonalBanks } from '../src/features/money/PersonalBanks';
import { personalBanking, type BankConnection } from '../src/features/money/personalBanking';
import { Pressable } from '../src/ui/primitives';

jest.mock('../src/features/money/personalBanking', () => ({
  personalBanking: {
    status: jest.fn(), banks: jest.fn(), authorize: jest.fn(), refresh: jest.fn(), disconnect: jest.fn(),
  },
}));
jest.mock('expo-haptics', () => ({ selectionAsync: async () => undefined }));

const api = jest.mocked(personalBanking);
const bank = 'Banco de prueba';
const account = { id: 'checking', lastFour: '1234', balance: null };
const connection: BankConnection = {
  id: 'link', bank, country: 'ES', validUntil: '2031-02-01T10:00:00Z', expired: false, accounts: [account],
};

let screen: ReactTestRenderer;
let change: (state: AppStateStatus) => void;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    change = listener;
    return { remove: jest.fn() };
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});

afterEach(async () => {
  if (screen) await act(async () => screen.unmount());
  jest.restoreAllMocks();
});

async function renderPanel() {
  await act(async () => { screen = create(createElement(PersonalBanks)); });
}

async function press(label: string) {
  const button = screen.root.findAllByType(Pressable).find(({ props }) =>
    props.accessibilityLabel === label || props.children?.props?.children === label,
  );
  expect(button).toBeDefined();
  expect(button!.props.disabled).toBeFalsy();
  await act(async () => { button!.props.onPress(); });
}

async function confirm(label: string) {
  const action = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2]?.find((button) => button.text === label);
  expect(action?.onPress).toBeDefined();
  await act(async () => { action!.onPress!(); });
}

it('does not expose bank actions to an unconfigured user', async () => {
  api.status.mockResolvedValue({ mode: 'disabled', connections: [] });
  await renderPanel();
  expect(screen.toJSON()).toBeNull();
  expect(api.banks).not.toHaveBeenCalled();
});

it('keeps demo balances, bank selection and revocation entirely local', async () => {
  await act(async () => { screen = create(createElement(PersonalBanks, { demo: true })); });
  expect(JSON.stringify(screen.toJSON())).toContain('DEMO LOCAL');
  await press('Consultar saldo');
  expect(JSON.stringify(screen.toJSON())).toContain(money('1250.40'));
  await press('Desconectar banco');
  await confirm('Desconectar');
  expect(JSON.stringify(screen.toJSON())).not.toContain('•••• 4821');
  await press('Conectar banco');
  await press('Caja del Mar');
  await confirm('Continuar');
  await press('Consultar saldo');
  expect(JSON.stringify(screen.toJSON())).toContain(money('824.75'));
  expect(Linking.openURL).not.toHaveBeenCalled();
  for (const method of Object.values(api)) expect(method).not.toHaveBeenCalled();
});

it('reloads after browser consent and requires explicit actions for balances and revocation', async () => {
  const url = 'https://auth.enablebanking.com/ais/start?sessionid=fake';
  api.status.mockResolvedValueOnce({ mode: 'sandbox', connections: [] })
    .mockResolvedValue({ mode: 'sandbox', connections: [connection] });
  api.banks.mockResolvedValue([bank]);
  api.authorize.mockResolvedValue(url);
  api.refresh.mockResolvedValue({
    ...connection, accounts: [{ ...account, balance: {
      amount: '-12.30', currency: 'EUR', kind: 'ITAV', fetchedAt: '2026-01-02T10:30:00Z',
    } }],
  });
  await renderPanel();
  await press('Conectar banco');
  expect(api.banks).toHaveBeenCalledWith('ES');
  await press(bank);
  expect(api.authorize).not.toHaveBeenCalled();
  await confirm('Continuar');
  expect(api.authorize).toHaveBeenCalledWith('ES', bank);
  expect(Linking.openURL).toHaveBeenCalledWith(url);
  await act(async () => { change('background'); change('active'); });
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(screen.toJSON())).toContain('•••• 1234');
  expect(api.refresh).not.toHaveBeenCalled();
  await press('Consultar saldo');
  expect(api.refresh).toHaveBeenCalledWith('link', 'checking');
  expect(JSON.stringify(screen.toJSON())).toContain(money('-12.30'));
  await press('Desconectar banco');
  expect(api.disconnect).not.toHaveBeenCalled();
  await confirm('Desconectar');
  expect(api.disconnect).toHaveBeenCalledWith('link');
  expect(JSON.stringify(screen.toJSON())).not.toContain('•••• 1234');
});
