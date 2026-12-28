import { expect, test } from '@playwright/test';

test('bank consent, on-demand balance and disconnect leave manual net worth unchanged', async ({ page }) => {
  // Use real sign-in and net-worth APIs. Intercept the bank boundary, including the browser redirect.
  const bank = 'Banco de pruebas';
  const account = { id: 'checking', lastFour: '1234' };
  const connection = {
    id: 'demo', bank, country: 'ES', validUntil: '2031-02-01T10:00:00Z', expired: false,
  };
  const balance = { amount: '1234.56', currency: 'EUR', kind: 'ITAV', fetchedAt: '2026-01-02T10:30:00Z' };
  const consentUrl = 'https://auth.enablebanking.com/mock-consent';
  let linked = false;
  let reads = 0;
  let authorization: unknown;
  const snapshot = () => ({ ...connection, accounts: [{ ...account, balance: reads ? balance : null }] });

  await page.route(/\/api\/v2\/banking(?:[/?].*)?$/, async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    const operation = request.method() + ' ' + pathname + search;
    switch (operation) {
      case 'GET /api/v2/banking':
        return route.fulfill({ json: { mode: 'sandbox', connections: linked ? [snapshot()] : [] } });
      case 'GET /api/v2/banking/banks?country=ES':
        return route.fulfill({ json: [bank] });
      case 'POST /api/v2/banking/authorizations':
        authorization = request.postDataJSON();
        return route.fulfill({ json: { url: consentUrl } });
      case 'POST /api/v2/banking/connections/demo/accounts/checking/balance':
        reads += 1;
        return route.fulfill({ json: snapshot() });
      case 'DELETE /api/v2/banking/connections/demo':
        linked = false;
        return route.fulfill({ status: 204 });
      default:
        throw new Error('Unexpected bank operation ' + operation);
    }
  });
  await page.route('https://auth.enablebanking.com/**', (route) => {
    expect(route.request().url()).toBe(consentUrl);
    return route.fulfill({
      contentType: 'text/html',
      body: '<a href="http://localhost:5173/money?banking=linked">Autorizar prueba</a>',
    });
  });

  await page.goto('/register');
  await page.getByLabel('Nombre').fill('Banking Playwright');
  await page.getByLabel('Correo electrónico').fill('playwright-banking-' + Date.now() + '@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('playwright-secure-password');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await page.getByRole('link', { name: 'Mi dinero', exact: true }).click();

  const panel = page.getByRole('region', { name: 'Mis bancos' });
  const total = page.getByText('Patrimonio total', { exact: true }).locator('..');
  await expect(total.getByText('0,00 €', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Conectar banco' }).click();
  await panel.getByLabel('Entidad').selectOption({ label: bank });
  await panel.getByRole('button', { name: 'Continuar con Enable Banking' }).click();
  await expect(page).toHaveURL(consentUrl);
  linked = true;
  await page.getByRole('link', { name: 'Autorizar prueba' }).click();
  await expect(panel.getByRole('status')).toContainText('Banco vinculado');
  await expect(page).toHaveURL(/\/money$/);
  expect(authorization).toEqual({ bank, country: 'ES', channel: 'web' });
  await expect(panel.getByText('Cuenta •••• 1234')).toBeVisible();
  expect(reads).toBe(0);
  await panel.getByRole('button', { name: 'Consultar saldo' }).click();
  await expect(panel.getByText('1.234,56 €')).toBeVisible();
  await expect(total.getByText('0,00 €', { exact: true })).toBeVisible();
  await page.reload();
  await expect(panel.getByText('1.234,56 €')).toBeVisible();
  expect(reads).toBe(1);

  await panel.getByRole('button', { name: 'Desconectar banco' }).click();
  expect(linked).toBe(true);
  await page.getByRole('dialog').getByRole('button', { name: 'Desconectar', exact: true }).click();
  await expect(panel.getByText('Cuenta •••• 1234')).toHaveCount(0);
  expect(linked).toBe(false);
  await expect(total.getByText('0,00 €', { exact: true })).toBeVisible();
});
