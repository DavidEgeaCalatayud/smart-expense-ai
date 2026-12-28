import * as SecureStore from 'expo-secure-store';

import { getAccessToken, getMobileUser, getRefreshToken, hasLocalWipeRequirement } from '../auth/secureCredentials';
import { fetchWithTimeout } from './fetchWithTimeout';

export const personalSetupEnabled = process.env.EXPO_PUBLIC_PERSONAL_SETUP === '1';

const serverKey = 'smart-expense-ai.personal-origin';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export function parsePersonalServer(input: string): string {
  // Accept one unambiguous HTTPS origin only. Reject userinfo, paths, query strings,
  // encoded characters, backslashes, internal whitespace and non-canonical IPv4.
  const match = /^https:\/\/([a-z0-9.-]{1,253})(?::([1-9]\d{0,4}))?\/?$/i.exec(input.trim());
  const host = match?.[1]?.toLowerCase();
  const port = Number(match?.[2] ?? '443');
  const labels = host?.split('.') ?? [];
  const isDns = labels.length >= 2 && labels.every(
    (part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part),
  ) && /^[a-z][a-z-]+$/.test(labels.at(-1) ?? '');
  const isIp = labels.length === 4 && labels.every((part) =>
    /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
  if (!host || (!isDns && !isIp) || port > 65535) {
    throw new Error('Introduce la dirección HTTPS del servidor sin rutas, parámetros ni credenciales.');
  }
  return 'https://' + host + (port === 443 ? '' : ':' + port);
}

export function previewServer(): string {
  // A fixed public test server, never a fallback for a private installation.
  return 'https://smart-expense-free.onrender.com';
}

export function readPersonalServer(): string | null {
  const saved = SecureStore.getItem(serverKey, options);
  return saved === null ? null : parsePersonalServer(saved);
}

export async function selectPersonalServer(input: string, preview = false): Promise<string> {
  const origin = parsePersonalServer(input);
  if (preview !== (origin === previewServer())) {
    throw new Error('El servidor de pruebas solo admite datos ficticios. Elige la opción de pruebas.');
  }
  // The gate is mounted outside AuthProvider. No authenticated client participates
  // in this probe and no session is allowed to cross server boundaries.
  const state = await Promise.all([getAccessToken(), getRefreshToken(), getMobileUser(), hasLocalWipeRequirement()]);
  if (state.some(Boolean)) throw new Error('Cierra la sesión anterior antes de cambiar de servidor.');
  if (!preview) {
    let response: Response;
    try {
      response = await fetchWithTimeout(origin + '/api/v2/banking', {
        headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error',
      });
    } catch {
      throw new Error('No se pudo contactar con el servidor. Comprueba la red y el certificado HTTPS.');
    }
    if ((response.url && response.url !== origin + '/api/v2/banking') ||
        ![401, 403].includes(response.status) ||
        !response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('No se encontró la API bancaria protegida. Comprueba la dirección y la versión de Smart Expense AI.');
    }
  }
  await SecureStore.setItemAsync(serverKey, origin, options);
  return origin;
}
