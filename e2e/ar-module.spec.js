import { test, expect } from '@playwright/test';

// La cámara real no se prueba aquí (headless sin dispositivos): se verifica
// que el módulo AR es accesible desde la navegación y que el Atelier se monta.
// El modo AR·QR Card está temporalmente desactivado (TASK-AR-010) y no debe
// ser accesible desde la interfaz. La prueba manual en dispositivos está
// documentada en docs/ar-modulo.md.
test('el módulo AR es accesible desde la cabecera y el QR no está disponible', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('button', { name: /cámara ar/i }).click();

  await expect(page.getByRole('heading', { name: /cámara inteligente/i })).toBeVisible();
  await expect(page.getByText(/escaneo documental con corrección de perspectiva/i)).toBeVisible();
  // Atelier montado en fase de cámara (sin dispositivo real: overlay de error
  // o guía, pero el flujo de captura está presente).
  await expect(page.getByText(/encuadra el documento completo/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /capturar/i })).toBeVisible();
  // QR desactivado temporalmente: ni pestaña ni acceso al lector interno.
  await expect(page.getByRole('tab', { name: /ar·qr/i })).toHaveCount(0);
  await expect(page.getByText(/ar·qr card/i)).toHaveCount(0);
});
