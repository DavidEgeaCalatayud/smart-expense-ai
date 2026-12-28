import { createElement, type ReactElement } from 'react';
import { Alert } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { PersonalServerGate, ServerIdentity } from '../src/features/auth/PersonalServerGate';
import { Button } from '../src/ui/Button';
import { Input } from '../src/ui/Input';
import { readPersonalServer, selectPersonalServer } from '../src/api/personalServer';

jest.mock('../src/api/personalServer', () => ({
  ...jest.requireActual('../src/api/personalServer'),
  readPersonalServer: jest.fn(), selectPersonalServer: jest.fn(),
}));
jest.mock('../src/ui/Icon', () => () => null);
jest.mock('expo-haptics', () => ({ selectionAsync: async () => undefined }));

let screen: ReactTestRenderer;
const origin = 'https://finanzas.example.org';
const render = async (child: ReactElement = createElement(ServerIdentity, { disabled: false })) => {
  await act(async () => { screen = create(createElement(PersonalServerGate, {}, child)); });
};
function has(text: string) { return JSON.stringify(screen.toJSON()).includes(text); }
async function press(label: string) {
  const button = screen.root.findAllByType(Button).find(({ props }) => props.label === label);
  expect(button).toBeDefined();
  await act(async () => { button!.props.onPress(); });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(readPersonalServer).mockReturnValue(null);
  jest.mocked(selectPersonalServer).mockImplementation(async (url) => url);
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(async () => {
  if (screen) await act(async () => screen.unmount());
  jest.restoreAllMocks();
});

it('previews banks without setting any server and keeps staging visibly distinct', async () => {
  await render();
  await press('Probar Mis bancos');
  expect(has('DEMO LOCAL')).toBe(true);
  await press('Salir de la demo');
  expect(selectPersonalServer).not.toHaveBeenCalled();
  await press('Abrir servidor de pruebas');
  expect(has('SOLO DATOS FICTICIOS')).toBe(true);
  expect(selectPersonalServer).toHaveBeenCalledWith('https://smart-expense-free.onrender.com', true);
  await press('Cambiar servidor');
  expect(has('Usar mi servidor')).toBe(true);
});

it('requires explicit confirmation of a private origin before showing login', async () => {
  await render();
  await press('Usar mi servidor');
  const input = screen.root.findByType(Input);
  await act(async () => input.props.onChangeText('http://insecure.example.org'));
  await press('Comprobar y continuar');
  expect(Alert.alert).not.toHaveBeenCalled();
  await act(async () => input.props.onChangeText(origin + '/'));
  await press('Comprobar y continuar');
  expect(selectPersonalServer).not.toHaveBeenCalled();
  const [, message, actions] = jest.mocked(Alert.alert).mock.calls[0]!;
  expect(message).toContain(origin);
  await act(async () => { actions![1]!.onPress!(); });
  expect(selectPersonalServer).toHaveBeenCalledWith(origin, false);
  expect(has('SERVIDOR PERSONAL')).toBe(true);
  expect(has(origin)).toBe(true);
});

it('restores a private server without a network probe or a fallback to staging', async () => {
  jest.mocked(readPersonalServer).mockReturnValue(origin);
  await render();
  expect(has(origin)).toBe(true);
  expect(selectPersonalServer).not.toHaveBeenCalled();
  expect(has('Abrir servidor de pruebas')).toBe(false);
});
