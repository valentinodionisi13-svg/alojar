import { expect, test, type Browser } from "@playwright/test";
import { APP, alertOf, expectStatus, signIn, users } from "./helpers";

// Phase 2 story, after organization.spec.ts (owner A already has a property).
test.describe.configure({ mode: "serial" });

const WEEK = "2027-01-11"; // a Monday, far from "today" so the test never depends on the clock

async function owner(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, APP, email);
  await expect(page).toHaveURL(`${APP}/`);
  return { context, page };
}

let typePath = "";

test("the owner creates an accommodation with a price and adds a unit", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/alojamientos`);
  await expect(page.getByText("Todavía no cargaste alojamientos en este complejo.")).toBeVisible();
  await page.getByRole("link", { name: "Nuevo alojamiento" }).first().click();
  await page.getByLabel("Nombre", { exact: true }).fill("Cabaña del bosque");
  await page.getByLabel("Precio por noche", { exact: true }).fill("85.000");
  await page.getByRole("button", { name: "Crear alojamiento" }).click();
  await expect(page).toHaveURL(/\/alojamientos\/[0-9a-f-]{36}(\?nuevo=1)?$/);
  typePath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: "Cabaña del bosque", level: 1 })).toBeVisible();

  await page.getByLabel("Nombre (opcional)", { exact: true }).fill("Cabaña 1");
  await page.getByRole("button", { name: "Agregar unidad" }).click();
  await expect(page.getByText("Cabaña 1", { exact: true })).toBeVisible();

  // Duplicate names inside a type are refused with a readable message.
  await page.getByLabel("Nombre (opcional)", { exact: true }).fill("cabaña 1");
  await page.getByRole("button", { name: "Agregar unidad" }).click();
  await expect(alertOf(page)).toHaveText("Ya existe algo con ese nombre. Probá con otro.");
  await context.close();
});

test("seasons override the base price and cannot overlap", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}${typePath}`);
  await expect(page.getByLabel("Precio por noche", { exact: true }).first()).toHaveValue("85.000");

  const season = page.locator("form", { has: page.getByLabel("Nombre de la temporada", { exact: true }) });
  await season.getByLabel("Nombre de la temporada", { exact: true }).fill("Temporada alta");
  await season.getByLabel("Desde", { exact: true }).fill("2027-01-01");
  await season.getByLabel("Hasta", { exact: true }).fill("2027-02-28");
  await season.getByLabel("Precio por noche", { exact: true }).fill("120.000");
  await season.getByRole("button", { name: "Agregar temporada" }).click();
  await expect(page.getByText("Temporada alta")).toBeVisible();
  await expect(page.getByText("$ 120.000")).toBeVisible();

  await season.getByLabel("Nombre de la temporada", { exact: true }).fill("Choque");
  await season.getByLabel("Desde", { exact: true }).fill("2027-02-20");
  await season.getByLabel("Hasta", { exact: true }).fill("2027-03-10");
  await season.getByLabel("Precio por noche", { exact: true }).fill("100.000");
  await season.getByRole("button", { name: "Agregar temporada" }).click();
  await expect(alertOf(page)).toHaveText("Esas fechas se superponen con otra temporada.");
  await context.close();
});

test("the owner blocks dates on the calendar and the overlap is refused", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/calendario?semana=${WEEK}`);
  await expect(page.getByRole("heading", { name: "Calendario", level: 1 })).toBeVisible();
  await expect(page.getByText("Cabaña 1", { exact: true })).toBeVisible();

  const block = page.locator("form", { has: page.getByLabel("Motivo (opcional)", { exact: true }) });
  await block.getByLabel("Desde", { exact: true }).fill("2027-01-12");
  await block.getByLabel("Hasta", { exact: true }).fill("2027-01-14");
  await block.getByLabel("Motivo (opcional)", { exact: true }).fill("Pintura");
  await block.getByRole("button", { name: "Bloquear" }).click();
  await expect(page.getByText("Fechas bloqueadas.")).toBeVisible();
  await expect(page.getByTitle("Pintura")).toBeVisible();

  await block.getByLabel("Desde", { exact: true }).fill("2027-01-14");
  await block.getByLabel("Hasta", { exact: true }).fill("2027-01-16");
  await block.getByRole("button", { name: "Bloquear" }).click();
  await expect(alertOf(page)).toHaveText("Esa unidad ya está ocupada o bloqueada en alguna de esas fechas.");

  await page.getByRole("button", { name: "Liberar fechas de Cabaña 1" }).click();
  await expect(page.getByTitle("Pintura")).toHaveCount(0);
  await context.close();
});

test("a pooled type counts free rooms and refuses to block more than exist", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}/alojamientos/nuevo`);
  await page.getByLabel("Nombre", { exact: true }).fill("Habitación doble");
  await page.getByRole("radio", { name: /Cupo por tipo/ }).check();
  await page.getByLabel("Cantidad de habitaciones", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Crear alojamiento" }).click();
  await expect(page).toHaveURL(/\/alojamientos\/[0-9a-f-]{36}(\?nuevo=1)?$/);
  await expect(page.getByLabel("Cantidad disponible", { exact: true })).toHaveValue("3");

  await page.goto(`${APP}/calendario?semana=${WEEK}`);
  const block = page.locator("form", { has: page.getByLabel("Motivo (opcional)", { exact: true }) });
  await block.getByLabel("Unidad", { exact: true }).selectOption({ label: "Habitación doble (por cantidad)" });
  await block.getByLabel("Cantidad de habitaciones", { exact: true }).fill("2");
  await block.getByLabel("Desde", { exact: true }).fill("2027-01-12");
  await block.getByLabel("Hasta", { exact: true }).fill("2027-01-13");
  await block.getByRole("button", { name: "Bloquear" }).click();
  await expect(page.getByText("Fechas bloqueadas.")).toBeVisible();
  await expect(page.getByLabel("1 habitación libre", { exact: true }).first()).toBeVisible();

  // The form clears itself after a successful save, so fill it in again.
  await block.getByLabel("Unidad", { exact: true }).selectOption({ label: "Habitación doble (por cantidad)" });
  await block.getByLabel("Cantidad de habitaciones", { exact: true }).fill("2");
  await block.getByLabel("Desde", { exact: true }).fill("2027-01-12");
  await block.getByLabel("Hasta", { exact: true }).fill("2027-01-13");
  await block.getByRole("button", { name: "Bloquear" }).click();
  await expect(alertOf(page)).toHaveText("No hay suficientes habitaciones libres en esas fechas.");
  await context.close();
});

test("another organization sees nothing of it", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerB);
  await page.goto(`${APP}/alojamientos`);
  await expect(page.getByText("Cabaña del bosque")).toHaveCount(0);
  await page.goto(`${APP}/calendario?semana=${WEEK}`);
  await expect(page.getByText("Cabaña 1", { exact: true })).toHaveCount(0);
  await expectStatus(page, `${APP}${typePath}`, 404);
  await context.close();
});
