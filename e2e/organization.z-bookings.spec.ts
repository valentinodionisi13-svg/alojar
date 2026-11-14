import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, expectStatus, signIn, users } from "./helpers";

// Phase 3 story, after the accommodations spec (owner A has a property).
test.describe.configure({ mode: "serial" });

// Dates are relative to "today" because bookings cannot start in the past.
function inDays(days: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return d.toISOString().slice(0, 10);
}

const FROM = inDays(30);
const TO = inDays(33); // 3 nights
const ADJ_FROM = inDays(40);
const ADJ_TO = inDays(42);

async function owner(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, APP, email);
  await expect(page).toHaveURL(`${APP}/`);
  return { context, page };
}

async function askFor(page: Page, from: string, to: string, guests = "2") {
  await page.goto(`${APP}/reservas/nueva`);
  await page.getByLabel("Alojamiento", { exact: true }).selectOption({ label: "Cabaña del lago" });
  await page.getByLabel("Entrada", { exact: true }).fill(from);
  await page.getByLabel("Salida", { exact: true }).fill(to);
  await page.getByLabel("Cantidad de huéspedes", { exact: true }).fill(guests);
  await page.getByRole("button", { name: "Ver disponibilidad y precio" }).click();
}

async function book(page: Page, name: string, options: { total?: string } = {}) {
  await page.getByLabel("Nombre y apellido", { exact: true }).fill(name);
  await page.getByLabel("Teléfono", { exact: true }).fill("11 5555-0001");
  if (options.total) await page.getByLabel("Total a cobrar (opcional)", { exact: true }).fill(options.total);
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page).toHaveURL(/\/reservas\/[0-9a-f-]{36}$/);
}

let firstPath = "";
let adjustedPath = "";

test("reception books a stay and sees the price before confirming", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);

  // A lodging with a base price of 50.000 per night and one unit.
  await page.goto(`${APP}/alojamientos/nuevo`);
  await page.getByLabel("Nombre", { exact: true }).fill("Cabaña del lago");
  await page.getByLabel("Precio por noche", { exact: true }).fill("50.000");
  await page.getByRole("button", { name: "Crear alojamiento" }).click();
  await expect(page).toHaveURL(/\/alojamientos\/[0-9a-f-]{36}(\?nuevo=1)?$/);
  await page.getByLabel("Nombre (opcional)", { exact: true }).fill("Lago 1");
  await page.getByRole("button", { name: "Agregar unidad" }).click();
  await expect(page.getByText("Lago 1", { exact: true })).toBeVisible();

  await page.goto(`${APP}/reservas`);
  await expect(page.getByRole("heading", { name: "Reservas", level: 1 })).toBeVisible();
  await expect(page.getByText("No hay reservas próximas.")).toBeVisible();

  await askFor(page, FROM, TO);
  await expect(page.getByTestId("quote-total")).toHaveText("$ 150.000");
  await book(page, "Ana Pérez");
  firstPath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: "Ana Pérez", level: 1 })).toBeVisible();
  await expect(page.getByTestId("booking-total")).toHaveText("$ 150.000");
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();
  await expect(page.getByTestId("booking-code")).toHaveText(/^[A-Z2-9]{6}$/);

  await page.goto(`${APP}/reservas`);
  await expect(page.getByText("Ana Pérez")).toBeVisible();
  await context.close();
});

test("the same dates are no longer available", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await askFor(page, inDays(31), inDays(32));
  await expect(page.getByText("No queda ninguna unidad libre en esas fechas.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar reserva" })).toHaveCount(0);
  await context.close();
});

test("a manual total is kept and flagged", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await askFor(page, ADJ_FROM, ADJ_TO);
  await expect(page.getByTestId("quote-total")).toHaveText("$ 100.000");
  await book(page, "Beto Gómez", { total: "90.000" });
  adjustedPath = new URL(page.url()).pathname;
  await expect(page.getByTestId("booking-total")).toHaveText("$ 90.000");
  await expect(page.getByText("El total fue modificado a mano al crear la reserva.")).toBeVisible();
  await context.close();
});

test("a person without a phone cannot book and a past date is refused", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await askFor(page, inDays(50), inDays(51));
  await page.getByLabel("Nombre y apellido", { exact: true }).fill("Sin teléfono");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page.getByText("Escribí un teléfono de contacto.")).toBeVisible();

  await askFor(page, inDays(-3), inDays(-1));
  await expect(page.getByText("La entrada no puede ser anterior a hoy.")).toBeVisible();
  await context.close();
});

test("payments: deposit setting, partial payment, overpayment refused, reversal", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);

  await page.goto(`${APP}/propiedades`);
  await page.getByLabel("Seña (%)", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Guardar seña" }).click();
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(page.getByLabel("Seña (%)", { exact: true })).toHaveValue("50");

  await page.goto(`${APP}${firstPath}`);
  await expect(page.getByText("Seña (50%)")).toBeVisible();
  await expect(page.getByText("$ 75.000", { exact: true })).toBeVisible();
  await expect(page.getByTestId("paid-total")).toHaveText("$ 0");
  await expect(page.getByTestId("payment-state")).toHaveText("Todavía no se registró ningún pago.");

  await page.getByLabel("Monto", { exact: true }).fill("75.000");
  await page.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByTestId("paid-total")).toHaveText("$ 75.000");
  await expect(page.getByTestId("balance-total")).toHaveText("$ 75.000");
  await expect(page.getByTestId("payment-state")).toHaveText("La seña está cubierta. Queda un saldo por cobrar.");

  await page.getByLabel("Monto", { exact: true }).fill("200.000");
  await page.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("El monto supera el saldo de la reserva.")).toBeVisible();

  await page.getByLabel("Motivo de la anulación (opcional)", { exact: true }).fill("Se cargó mal");
  await page.getByRole("button", { name: "Anular pago" }).click();
  await expect(page.getByTestId("paid-total")).toHaveText("$ 0");
  await expect(page.getByText("Pago anulado")).toBeVisible();
  await expect(page.getByText(/^Anulación · Se cargó mal/)).toBeVisible();

  await page.getByLabel("Monto", { exact: true }).fill("150.000");
  await page.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByTestId("balance-total")).toHaveText("$ 0");
  await expect(page.getByTestId("payment-state")).toHaveText("La reserva está pagada por completo.");
  await context.close();
});

test("check in, check out and the calendar", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}${firstPath}`);
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page.getByText("Alojado", { exact: true })).toBeVisible();
  // A stay in progress can no longer be cancelled.
  await expect(page.getByRole("button", { name: "Cancelar reserva" })).toHaveCount(0);

  await page.goto(`${APP}/calendario?semana=${mondayOf(FROM)}`);
  await expect(page.getByRole("link", { name: "Ana Pérez" })).toBeVisible();
  await page.getByRole("link", { name: "Ana Pérez" }).click();
  await expect(page).toHaveURL(`${APP}${firstPath}`);

  await page.getByRole("button", { name: "Registrar salida" }).click();
  await expect(page.getByText("Salió", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Registrar salida" })).toHaveCount(0);
  await context.close();
});

test("cancelling frees the dates and keeps the record", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerA);
  await page.goto(`${APP}${adjustedPath}`);
  await page.getByLabel("Motivo (opcional)", { exact: true }).fill("El huésped avisó que no viaja");
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
  await expect(page.getByText("Las fechas quedaron libres para otras reservas.")).toBeVisible();
  await expect(page.getByText("El huésped avisó que no viaja")).toBeVisible();

  // The dates can be booked again.
  await askFor(page, ADJ_FROM, ADJ_TO);
  await expect(page.getByRole("button", { name: "Confirmar reserva" })).toBeVisible();

  await page.goto(`${APP}/reservas?vista=cancelled`);
  await expect(page.getByText("Beto Gómez")).toBeVisible();
  await context.close();
});

test("another organization sees nothing of it", async ({ browser }) => {
  const { context, page } = await owner(browser, users.ownerB);
  await page.goto(`${APP}/reservas`);
  await expect(page.getByText("Ana Pérez")).toHaveCount(0);
  await expectStatus(page, `${APP}${firstPath}`, 404);
  await expectStatus(page, `${APP}${adjustedPath}`, 404);
  await context.close();
});
