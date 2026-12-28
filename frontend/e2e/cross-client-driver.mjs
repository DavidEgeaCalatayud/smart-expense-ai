import { chromium, expect } from '@playwright/test';

const [, , mode, email, password] = process.argv;
const baseURL = process.env.CROSS_CLIENT_BASE_URL ?? 'http://localhost:5173';

if (!['create-web', 'assert-native'].includes(mode) || !email || !password) {
  console.error('Usage: node e2e/cross-client-driver.mjs <create-web|assert-native> <email> <password>');
  process.exit(2);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL });
const page = await context.newPage();

try {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Tu visión financiera' })).toBeVisible({ timeout: 20_000 });

  await page.getByRole('link', { name: 'Movimientos', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Movimientos', exact: true })).toBeVisible({ timeout: 20_000 });

  if (mode === 'create-web') {
    const transactionDate = new Date().toISOString().slice(0, 10);
    const form = page.getByRole('form', { name: 'Formulario para añadir movimiento' });
    await form.getByLabel('Comercio').fill('Web Bridge Coffee');
    await form.getByLabel('Importe').fill('23.45');
    await form.getByLabel('Descripción').fill('Cross-client browser to Android E2E');
    await form.getByLabel('Fecha').fill(transactionDate);
    await form.getByRole('button', { name: 'Añadir movimiento' }).click();

    const row = page.getByRole('row').filter({ hasText: 'Web Bridge Coffee' });
    await expect(row).toContainText('€23.45', { timeout: 20_000 });
    await expect(page.getByRole('status').filter({ hasText: 'Movimiento guardado.' })).toBeVisible();
    console.log('Cross-client browser created Web Bridge Coffee.');
  } else {
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Movimientos', exact: true })).toBeVisible({ timeout: 20_000 });
    const row = page.getByRole('row').filter({ hasText: 'Native Bridge Coffee' });
    await expect(row).toContainText('€34.56', { timeout: 30_000 });
    console.log('Cross-client browser observed Native Bridge Coffee.');
  }
} finally {
  await context.close();
  await browser.close();
}
