import { expect, test } from '@playwright/test';


function localDateDaysAgo(days: number): string {
  const value = new Date();
  value.setHours(12, 0, 0, 0);
  value.setDate(value.getDate() - days);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}


test('recurring transaction history becomes an explainable upcoming-payments calendar', async ({ page }) => {
  const unique = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `playwright-recurring-${unique}@example.com`;
  const password = 'playwright-secure-password';
  const merchant = `Weekly Cloud ${unique}`;

  await page.goto('/register');
  await page.getByLabel('Nombre').fill('Recurring Calendar User');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Tu visión financiera' })).toBeVisible();

  await page.getByRole('link', { name: 'Movimientos' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Movimientos', exact: true })).toBeVisible();
  const form = page.getByRole('form', { name: 'Formulario para añadir movimiento' });
  const categorySelect = form.getByRole('combobox', { name: 'Categoría', exact: true });
  await expect(categorySelect).toHaveValue('Food');

  for (const daysAgo of [28, 21, 14, 7]) {
    await form.getByLabel('Comercio').fill(merchant);
    await form.getByLabel('Importe').fill('10.99');
    await form.getByLabel('Descripción').fill(`Recurring calendar occurrence ${daysAgo}`);
    await form.getByLabel('Fecha').fill(localDateDaysAgo(daysAgo));
    await categorySelect.selectOption({ label: 'Subscriptions' });
    await form.getByRole('button', { name: 'Añadir movimiento' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Movimiento guardado.' })).toBeVisible();
    await expect(form.getByLabel('Comercio')).toHaveValue('');
    await expect(form.getByRole('button', { name: 'Añadir movimiento' })).toBeEnabled();
  }

  await page.getByRole('link', { name: 'Predicciones' }).click();
  await expect(page.getByRole('heading', { name: 'Predicciones' })).toBeVisible();

  const calendar = page.getByRole('region', { name: 'Calendario de pagos recurrentes próximos' });
  await expect(calendar.getByText(merchant)).toHaveCount(5);
  await expect(calendar.getByText('Previsto')).toHaveCount(5);
  await expect(page.getByText('Previsto en los próximos 30 días').locator('..')).toContainText('€54.95');
  await expect(page.getByText('Pagos recurrentes atrasados').locator('..')).toContainText('0');
});
