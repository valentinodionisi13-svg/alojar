import { expect, test, type Browser } from "@playwright/test";
import { APP, alertOf, expectStatus, signIn, users } from "./helpers";

// One story, in order: the owner works, invites someone, and another organization sees none of it.
test.describe.configure({ mode: "serial" });

let inviteLink = "";
let inviteeMembershipPath = "";

async function owner(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, APP, email);
  await expect(page).toHaveURL(`${APP}/`);
  return { context, page };
}

test("the owner creates a property and the plan limit stops the second one", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/propiedades/nueva`);
  await page.getByLabel("Nombre").fill("Cabañas del Lago");
  await page.getByRole("button", { name: "Crear propiedad" }).click();
  await expect(page).toHaveURL(`${APP}/propiedades`);
  await expect(page.getByText("Cabañas del Lago")).toBeVisible();

  // Starter plan: 1 property. The database refuses the second and the screen says so.
  await page.goto(`${APP}/propiedades/nueva`);
  await page.getByLabel("Nombre").fill("Segunda propiedad");
  await page.getByRole("button", { name: "Crear propiedad" }).click();
  await expect(alertOf(page)).toHaveText("Llegaste al límite de tu plan.");
  await context.close();
});

test("the owner invites someone and gets a one-time link", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/usuarios`);
  await page.getByLabel("Email").fill(users.invitee);
  await page.getByLabel("Rol").selectOption({ label: "Recepción" });
  await page.getByRole("button", { name: "Crear invitación" }).click();
  const link = page.getByLabel("Invitación creada");
  await expect(link).toBeVisible();
  inviteLink = await link.inputValue();
  expect(inviteLink).toMatch(/^http:\/\/app\.alojar\.localhost:\d+\/auth\/invitation\/[A-Za-z0-9_-]{20,}$/);
  await context.close();
});

test("the invited person signs in, accepts and lands in a limited panel", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(inviteLink);
  await page.getByRole("link", { name: "Ya tengo cuenta" }).click();
  await page.getByLabel("Email").fill(users.invitee);
  await page.getByLabel("Contraseña").fill("E2e-Passw0rd!");
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(inviteLink);
  await page.getByLabel("Tu nombre completo").fill("Invitada E2E");
  await page.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(page).toHaveURL(`${APP}/`);
  await expect(page.getByRole("heading", { name: "E2E Organización A" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Menú principal" });
  await expect(nav.getByRole("link", { name: "Inicio" })).toBeVisible();
  // Reception cannot manage users or settings.
  await expect(nav.getByRole("link", { name: "Usuarios" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Ajustes" })).toHaveCount(0);
  await expectStatus(page, `${APP}/usuarios`, 404);

  // The same link cannot be used twice.
  await page.goto(inviteLink);
  await page.getByLabel("Tu nombre completo").fill("Otra vez");
  await page.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(alertOf(page)).toBeVisible();
  await context.close();
});

test("the owner sees the new member with name and email", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/usuarios`);
  const row = page.getByRole("listitem").filter({ hasText: users.invitee });
  await expect(row).toContainText("Invitada E2E");
  await expect(row).toContainText("Recepción");
  inviteeMembershipPath = (await row.getByRole("link", { name: "Acceso" }).getAttribute("href")) ?? "";
  expect(inviteeMembershipPath).toMatch(/^\/usuarios\/[0-9a-f-]{36}$/);
  await context.close();
});

test("another organization cannot see or open any of it", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerB);
  await page.goto(`${APP}/propiedades`);
  await expect(page.getByText("Cabañas del Lago")).toHaveCount(0);
  await expect(page.getByText("Todavía no cargaste ninguna propiedad.")).toBeVisible();

  await page.goto(`${APP}/usuarios`);
  await expect(page.getByText(users.invitee)).toHaveCount(0);
  await expect(page.getByText(users.ownerA)).toHaveCount(0);

  // The other organization's membership page does not exist for us.
  await expectStatus(page, `${APP}${inviteeMembershipPath}`, 404);
  await context.close();
});

test("settings are saved by the owner", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/ajustes`);
  await page.getByLabel("Nombre de contacto").fill("Recepción central");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();
  await context.close();
});
