import { expect, test } from "@playwright/test";
import { ADMIN, APP, alertOf, expectStatus, signIn, users } from "./helpers";

test.describe("sign-in and access gates", () => {
  test("a wrong password gives one generic message", async ({ page }) => {
    await page.goto(`${APP}/auth/login`);
    await page.getByLabel("Email").fill(users.ownerA);
    await page.getByLabel("Contraseña").fill("not-the-password");
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(alertOf(page)).toHaveText("El email o la contraseña no son correctos.");
    // An unknown email gets the same message: no account enumeration.
    await page.getByLabel("Email").fill("nobody@e2e.invalid");
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(alertOf(page)).toHaveText("El email o la contraseña no son correctos.");
  });

  test("a destination on another site is ignored after sign-in", async ({ page }) => {
    await signIn(page, APP, users.ownerA, "/auth/login?next=https%3A%2F%2Fevil.test%2Fphish");
    await expect(page).toHaveURL(`${APP}/`);
    await expect(page.getByRole("heading", { name: "E2E Organización A" })).toBeVisible();
  });

  test("visitors without a session are sent to sign-in", async ({ page }) => {
    await page.goto(`${APP}/propiedades`);
    await expect(page).toHaveURL(/\/auth\/login$/);
  });

  test("the admin area answers 404 without a session", async ({ page }) => {
    for (const path of ["/", "/organizaciones", "/planes", "/auditoria"]) {
      await expectStatus(page, `${ADMIN}${path}`, 404);
    }
  });

  test("the organization host does not serve admin pages", async ({ page }) => {
    await signIn(page, APP, users.ownerA);
    await expect(page).toHaveURL(`${APP}/`);
    await expectStatus(page, `${APP}/organizaciones`, 404);
  });

  test("an organization owner never gets into the admin area", async ({ page }) => {
    await signIn(page, ADMIN, users.ownerA);
    // Admin sign-in demands MFA enrollment; being signed in is not enough.
    await expect(page).toHaveURL(/\/auth\/mfa/);
    await expectStatus(page, `${ADMIN}/organizaciones`, 404);
  });
});
