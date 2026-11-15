import { expect, test, type Page } from "@playwright/test";
import { ADMIN, APP, alertOf, expectStatus, signIn, totp, users } from "./helpers";

// The platform owner: MFA enrollment, creating and suspending organizations.
test.describe.configure({ mode: "serial" });

test("the platform owner enrolls MFA and reaches the admin panel", async ({ page }) => {
  await signIn(page, ADMIN, users.platform);
  await expect(page).toHaveURL(/\/auth\/mfa/);
  await expect(page.getByRole("heading", { name: "Activá la verificación en dos pasos" })).toBeVisible();

  await page.getByRole("button", { name: "Generar código QR" }).click();
  const secret = (await page.locator("code.font-mono").innerText()).trim();
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await page.getByLabel("Código de 6 dígitos").fill(totp(secret));
  await page.getByRole("button", { name: "Activar verificación" }).click();

  await expect(page).toHaveURL(`${ADMIN}/`);
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();
  await page.goto(`${ADMIN}/organizaciones`);
  await expect(page.getByRole("heading", { name: "Organizaciones" })).toBeVisible();
  await expect(page.getByText("E2E Organización A")).toBeVisible();
  await page.context().storageState({ path: "test-results/platform-state.json" });
});

test.describe("with the platform session", () => {
  test.use({ storageState: "test-results/platform-state.json" });

  async function openOrg(page: Page, name: string) {
    await page.goto(`${ADMIN}/organizaciones`);
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }

  test("creates an organization and invites its owner", async ({ page }) => {
    await page.goto(`${ADMIN}/organizaciones/nueva`);
    await page.getByLabel("Nombre", { exact: true }).fill("E2E Hotel Nuevo");
    await page.getByRole("button", { name: "Crear organización" }).click();
    await expect(page.getByRole("heading", { name: "E2E Hotel Nuevo" })).toBeVisible();
    await expect(page.getByText("0 de 1").first()).toBeVisible(); // usage: 0 properties of 1 allowed
    await page.getByLabel("Email del propietario").fill("nuevo-dueno@e2e.invalid");
    await page.getByRole("button", { name: "Crear enlace" }).click();
    await expect(page.getByLabel("Enlace creado")).toHaveValue(/\/auth\/invitation\//);
  });

  test("plans and audit screens load", async ({ page }) => {
    await page.goto(`${ADMIN}/planes`);
    await expect(page.getByRole("heading", { name: "Starter" })).toBeVisible();
    await page.goto(`${ADMIN}/auditoria`);
    await expect(page.getByRole("heading", { name: "Auditoría" })).toBeVisible();
    await expect(page.getByRole("listitem").first()).toBeVisible();
  });

  test("a suspended organization becomes read-only for its own owner", async ({ page, browser }) => {
    await openOrg(page, "E2E Organización A");
    await page.getByRole("button", { name: "Suspender" }).click();
    await expect(page.getByText("Suspendida").first()).toBeVisible();

    const context = await browser.newContext();
    const owner = await context.newPage();
    await signIn(owner, APP, users.ownerA);
    await expect(owner).toHaveURL(`${APP}/`);
    await owner.goto(`${APP}/ajustes`);
    await owner.getByLabel("Nombre de contacto").fill("No debería guardarse");
    await owner.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(owner.getByText("Cambios guardados.")).toHaveCount(0);
    await expect(alertOf(owner)).toContainText("suspendida");
    await context.close();

    // Reactivate so the data is left as found.
    await openOrg(page, "E2E Organización A");
    await page.getByRole("button", { name: "Reactivar" }).click();
    await expect(page.getByText("Activa").first()).toBeVisible();
  });

  test("an organization owner still gets 404 on the admin host", async ({ browser }) => {
    // Explicitly empty: this describe's platform session must not leak into the new context.
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await signIn(page, ADMIN, users.ownerB);
    await expectStatus(page, `${ADMIN}/organizaciones`, 404);
    await context.close();
  });
});
