export const FULL_E2E_VIEWPORT = Object.freeze({ width: 1440, height: 900 });

export async function setE2EViewport(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(100);
}

export async function ensureFullViewport(page) {
  const current = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  if (current.width !== FULL_E2E_VIEWPORT.width || current.height !== FULL_E2E_VIEWPORT.height) {
    await setE2EViewport(page, FULL_E2E_VIEWPORT.width, FULL_E2E_VIEWPORT.height);
  }
}
