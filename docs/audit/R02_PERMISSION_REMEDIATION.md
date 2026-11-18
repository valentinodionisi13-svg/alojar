# R-02 — Plan de corrección de permisos de tablas

**Estado (2026-11-18): IMPLEMENTADO LOCALMENTE, SIN COMMIT, NADA APLICADO EN PRODUCCIÓN.** Las seis migraciones (M1, M1b, M2, M3a, M3b y M2b) están escritas en `supabase/migrations`; D17 fue aprobada. Aplicarlas en producción no está autorizado: cada una requiere tu aprobación explícita, una por vez.
Depende de: `AUDITORIA_INTEGRAL_LAGUNEAR.md` (hallazgo R-02). Se ejecuta recién en la Fase C, con tu aprobación explícita.

> **Actualización M3 (2026-11-18):** donde este documento dice "staging", léase el staging vigente según `docs/decisions/0026-staging-and-release-flow.md`: **Supabase local con los permisos por defecto + CI/E2E**. No existe un staging alojado ni un segundo proyecto de Supabase. Las migraciones de producción se aplican a mano, de a una y con tu aprobación. Las decisiones técnicas y de seguridad de R-02 (qué se revoca, qué se vuelve a otorgar, M2, el trigger, las pruebas) **no cambian**.

## 0. Estado real de cada pieza (2026-11-18)

Esta sección manda sobre el resto del documento.

| Pieza | Archivo | Estado |
| --- | --- | --- |
| **M1**: permisos mínimos de las 9 tablas y cierre de las secuencias existentes (D13) | `supabase/migrations/20261118000001_restore_table_privileges.sql` | Escrita y probada en local. **No aplicada en producción** |
| **M1b**: guarda de `guests.guest_account_id` (trigger) | `supabase/migrations/20261118000002_guard_guest_account_link.sql` | Ídem |
| **M2**: privilegios por defecto de `anon`, `authenticated` y `PUBLIC` | `supabase/migrations/20261118000003_lock_default_privileges.sql` | Ídem |
| **M3a**: lecturas mínimas de `service_role` (D16), por columna | `supabase/migrations/20261118000004_service_role_minimum_grants.sql` | Ídem. Aditiva |
| **M3b**: quitar a `service_role` lo que el código no usa (D17) | `supabase/migrations/20261118000005_service_role_revoke_excess.sql` | Escrita y probada en local. **No aplicada en producción**. Exige M3a |
| **M2b**: objetos futuros cerrados también para `service_role` (D17) | `supabase/migrations/20261118000006_service_role_closed_defaults.sql` | Ídem. Se aplica después de M3b |
| Reversas de las seis | `supabase/reversals/R_*.sql` | Probadas en local contra una instantánea completa del catálogo |
| Pruebas (`phase8`, `phase9`, privilegios por defecto de Supabase, `scripts/test-db.sh`, `scripts/r02-migrations.test.ts`) | `supabase/tests/`, `scripts/` | Incorporadas y pasando (sección 9) |

**Decisiones aprobadas:** **D13** (secuencias), **D16** (permisos mínimos y explícitos de `service_role`, en migración separada) y **D17** (M3b y M2b forman parte de la remediación). Las propuestas que vivían en `supabase/proposed/d17` pasaron a ser migraciones y esa carpeta se retiró después de comprobar que su SQL quedó íntegramente trasladado. **D14** queda como está: se mantiene la actualización de `full_name`, `phone` y `email` en `guests`.

**Dependencias.** Orden: M1, M1b, M2, M3a, M3b, M2b. M3b exige M3a, porque vuelve a otorgar sus permisos; M2b se aplica después de M3b. Nada se aplica a producción: ADR 0026 (las migraciones de producción se aplican a mano, de a una, con tu aprobación, y no se toca el historial de `alojar-dev`).

**Estado actual frente a estado objetivo.**

| Aspecto | Hoy en producción | Tras M1, M1b, M2, M3a | Tras además M3b y M2b |
| --- | --- | --- | --- |
| `anon` y `authenticated` sobre las 9 tablas | Todo, con `TRUNCATE` | Solo lo mínimo, por columna | Igual |
| Secuencias | Abiertas a `anon` y `authenticated` | Cerradas | Igual |
| `guests.guest_account_id` | Sin barrera efectiva | Permiso por columna más trigger | Igual |
| Tablas, secuencias y funciones futuras de `anon`, `authenticated`, `PUBLIC` | Abiertas por defecto | Cerradas por defecto | Igual |
| `service_role` | Todo, por los defaults de Supabase | Igual, pero con sus lecturas declaradas explícitamente | Solo lo que el código usa; objetos nuevos cerrados |
| Dependencia de los defaults de Supabase | Total | Ya no hace falta para lo que el código necesita | Ninguna |

## 1. Resumen para el dueño del producto

**Qué pasa.** En la base de datos real, nueve tablas de reservas, pagos y tarifas tienen todos los permisos abiertos para dos "roles" de la API: los visitantes sin sesión (`anon`) y los usuarios con sesión (`authenticated`). No era la intención: las migraciones pedían permisos mínimos, por columna.

**Por qué ocurre.** Supabase, al crear una tabla nueva, le da todos los permisos a esos roles por defecto. La primera migración los quitó una sola vez, y las tablas creadas después los heredaron. Las pruebas del repositorio corren en una base que **no** simula ese comportamiento, así que no lo vieron.

**Qué no pasa.** No hay fuga de datos hoy. Cada tabla tiene además **RLS** (reglas por fila) y esa barrera sigue funcionando: la comprobé con un experimento local. Lo que falta es la segunda barrera.

**Qué propongo.** Una migración que (1) quita esos permisos, (2) devuelve exactamente los que las migraciones originales querían, (3) cambia el comportamiento por defecto para que no vuelva a pasar con tablas futuras, y (4) agrega un seguro para una columna delicada (`guests.guest_account_id`). Más pruebas nuevas que reproducen los permisos reales de Supabase.

**Qué te pido.** Revisar lo implementado y decidir, por separado, su aplicación en producción y D17 (sección 11). Recomiendo no aplicar nada en producción antes de verificarlo en el staging vigente (Supabase local con los permisos por defecto + CI/E2E) y de tener un backup.

## 2. Evidencia (cómo lo comprobé)

| Fuente | Qué hice | Cuándo | Efecto |
| --- | --- | --- | --- |
| Catálogo de la base real (solo lectura) | Listé permisos de tabla, de columna y valores por defecto de las 31 tablas de `public` | 2026-11-17 | Sin cambios |
| Base de pruebas local (PostgreSQL 16, el estado "intencional") | Misma consulta | 2026-11-17 | Sin cambios en nada real |
| Experimento descartable | Recreé una base local **con** los permisos por defecto de Supabase y corrí las 10 pruebas SQL del repo | 2026-11-17 | **28 comprobaciones fallan**; en todas, RLS o un trigger siguen bloqueando el acceso (0 filas o error de política) |

**Resultado de comparar la base real contra el estado intencional:** de 31 tablas, **solo 9 difieren**, y **solo en el permiso de tabla**. Los permisos por columna de las 31 tablas, y los permisos de las otras 22 tablas, son idénticos al estado intencional. Por eso la corrección es chica y exacta.

Valores por defecto vigentes en la base real (`pg_default_acl`, dueño `postgres`, esquema `public`): tablas, secuencias y funciones se otorgan por defecto a `anon`, `authenticated` y `service_role`. Es lo que generó el desvío.

## 3. Permisos actuales vs permisos mínimos (las 9 tablas)

Abreviaturas: S=SELECT, I=INSERT, U=UPDATE, D=DELETE, y los privilegios de tabla `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` (este último existe en PostgreSQL 17). "cols" = permiso solo sobre las columnas listadas.

| Tabla | `anon` hoy | `authenticated` hoy | **`anon` mínimo** | **`authenticated` mínimo** (= lo que pedían las migraciones) |
| --- | --- | --- | --- | --- |
| `booking_nights` | todo (S, I, U, D, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN) | todo | **nada** | S |
| `bookings` | todo | todo | **nada** | S |
| `guests` | todo | todo (+ U por columna) | **nada** | S; U solo en `full_name`, `phone`, `email` |
| `payments` | todo | todo | **nada** | S |
| `platform_organization_notes` | todo | D, S, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN | **nada** | S |
| `rates` | todo | todo (+ I/U por columna) | **nada** | S, D; I en `organization_id`, `property_id`, `unit_type_id`, `name`, `period`, `price_minor`, `min_nights`; U en `name`, `period`, `price_minor`, `min_nights` |
| `unit_occupancy` | todo | todo | **nada** | S |
| `unit_types` | todo | todo (+ I/U por columna) | **nada** | S; I en `organization_id`, `property_id`, `name`, `description`, `kind`, `max_guests`, `bedrooms`, `amenities`, `sort_order`; U en `name`, `description`, `max_guests`, `bedrooms`, `amenities`, `sort_order`, `status`, `archived_at` |
| `units` | todo | todo (+ I/U por columna) | **nada** | S; I en `organization_id`, `property_id`, `unit_type_id`, `name`, `sort_order`; U en `name`, `sort_order`, `status`, `archived_at` |

Origen de los "mínimos": migraciones 7 (`unit_types`, `units`, `rates`, `unit_occupancy`), 8 (`guests`, `bookings`, `booking_nights`), 9 (`payments`) y 14.2 + 14.3 (`platform_organization_notes`: la 14.3 revocó INSERT y UPDATE porque las notas se escriben solo por la función `platform_save_notes`). Esos permisos por columna **ya existen en la base real**; lo que los anula es el permiso de tabla completo.

**Dato técnico clave.** En PostgreSQL, quitar un permiso a nivel tabla **también quita los permisos por columna** de ese rol. Por eso la migración quita todo y **vuelve a otorgar** lo mínimo en el mismo paso, dentro de una transacción.

## 4. Impacto sobre cada rol

| Rol | Qué es | Impacto de la corrección |
| --- | --- | --- |
| `anon` | Visitante sin sesión. La app lo usa solo para tres funciones públicas (`site_content`, `site_quote`, `site_booking_lookup`), ✅ verificado en el código | **Pierde todo acceso directo a las 9 tablas.** Esas tres funciones siguen andando: corren con los permisos de su dueño (`SECURITY DEFINER`) |
| `authenticated` | Usuario con sesión (panel y huésped) | Queda con los permisos originales. Las pantallas siguen funcionando porque solo escriben columnas que están en la lista (sección 6) |
| `service_role` | Clave de servidor (checkout, webhook, cron) | M1 y M2 **no lo cambian**. M3a le agrega lecturas explícitas y M3b (D17, aprobada) le quita lo que el código no usa. Hoy depende de los privilegios por defecto de Supabase: las tablas creadas después de la migración 3 nunca se le otorgaron explícitamente (la prueba `phase9` lo muestra) |
| `postgres` (dueño) y SQL editor del panel de Supabase | Administración | **Sin cambios** |
| Funciones `SECURITY DEFINER` (reservas, pagos, disponibilidad) | Escriben las tablas en nombre del usuario | **Sin cambios**: usan los permisos del dueño |
| Triggers de auditoría e integridad | Internos | **Sin cambios** |
| `supabase_auth_admin`, `dashboard_user` y otros de Supabase | Servicios internos | No tocados |

## 5. Tratamiento de `ALTER DEFAULT PRIVILEGES`

**Qué es.** Es la regla que dice "toda tabla nueva en `public` nace con estos permisos". Hoy dice "dárselos todos a `anon`, `authenticated` y `service_role`". Mientras no se cambie, **cada tabla nueva repite el problema** si alguien olvida el `revoke`.

**M2 (migración separada, `20261118000003`): escrita y probada en local; no aplicada en producción, pendiente de tu aprobación.**

- Quitar a `anon` y `authenticated` los permisos por defecto sobre **tablas**, **secuencias** y **funciones** nuevas del dueño `postgres` en `public` (una sentencia por tipo de objeto: `ALTER DEFAULT PRIVILEGES` acepta un solo tipo por vez).
- **`PUBLIC` y `EXECUTE`:** PostgreSQL da `EXECUTE` sobre toda función nueva a `PUBLIC` por defecto. Un `REVOKE` por esquema **no lo quita**; solo lo quita la forma **global** (sin `IN SCHEMA`): `alter default privileges for role postgres revoke execute on functions from public`. La versión anterior de este documento usaba solo la forma por esquema y **no cerraba** ese permiso.
- **Extensiones:** la forma global también alcanzaría a las extensiones que se instalen después, así que se agrega una excepción solo para el esquema `extensions`.
- **Secuencias (D13, aprobado):** se revocan a `anon` y `authenticated`, tanto las existentes (en M1) como, si se confirma el alcance, las futuras (en M2). Hoy solo hay una identidad (`audit_log`), escrita por triggers `SECURITY DEFINER`.
- **`service_role`:** M2 no lo toca. Cerrarle también los objetos nuevos es M2b, que depende de D17.

**Alcance real.** Solo afecta a objetos que cree el rol `postgres` **después** del cambio. Los objetos existentes no cambian. Las entradas por defecto del rol `supabase_admin` (objetos internos de Supabase) no se tocan, y `postgres` no puede cambiarlas: si algún día un objeto de `public` lo creara `supabase_admin`, M2 no lo alcanzaría (la prueba P15 lo detectaría).

**Efecto buscado.** Una tabla o función nueva sin `grant` explícito queda **cerrada** (falla segura) en vez de abierta. Las migraciones del repo ya otorgan de forma explícita, así que el flujo normal no cambia.

**Cosas a verificar antes de aplicar** 🔎:

- Que las migraciones realmente corran como `postgres` en cada entorno (en producción las aplica `apply_migration`; en el stack local y en el CI, el CLI (`supabase start`)). Si corrieran con otro rol, la cláusula `FOR ROLE` debe coincidir.
- Que la documentación vigente de Supabase no cambie el modelo de exposición de tablas (hay discusión sobre cambiar los permisos por defecto de proyectos nuevos); verificar al momento de ejecutar.
- Que el panel de Supabase (Table Editor) siga funcionando. Corre como `postgres`, así que no debería notarse.

## 6. Riesgo de bloquear funcionalidades existentes

### 6.1 Qué hace la app hoy con estas tablas (✅ buscado en `src/`)

| Operación en el código | Tabla | Permiso necesario | ¿Queda cubierto? |
| --- | --- | --- | --- |
| Leer (listas, calendario, inicio, detalle) | `unit_types`, `units`, `rates`, `unit_occupancy`, `bookings`, `booking_nights`, `payments`, `platform_organization_notes` | S | ✅ |
| Leer huéspedes dentro de una reserva (`bookings` con `guests(full_name)`) | `guests` | S | ✅ |
| Crear tipo de alojamiento | `unit_types` | I en: `organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities` (8 columnas que envía el código) | ✅ todas están en la lista |
| Editar tipo de alojamiento | `unit_types` | U en: `name, description, max_guests, bedrooms, amenities, status` | ✅ |
| Crear unidad | `units` | I en: `organization_id, property_id, unit_type_id, name` | ✅ |
| Archivar unidad | `units` | U en: `archived_at` | ✅ |
| Crear tarifa (base y temporada) | `rates` | I en: `organization_id, property_id, unit_type_id, name, price_minor, min_nights, period` | ✅ |
| Editar tarifa base | `rates` | U en: `price_minor, min_nights` | ✅ |
| Borrar tarifa de temporada | `rates` | D | ✅ |
| Devolver la fila insertada (`.select()` tras `insert`) | las anteriores | S | ✅ |
| Llamadas de visitantes | — | solo funciones (`rpc`), nunca tablas | ✅ no usa permisos de tabla |
| Editar huéspedes directamente | `guests` | U en `full_name, phone, email` | **El código actual no lo usa** (no hay ninguna pantalla que haga `update` sobre `guests`); queda el permiso por diseño original |

Resultado: **cada columna que el código escribe está en la lista mínima.** No encontré ninguna escritura directa sobre `bookings`, `booking_nights`, `payments`, `unit_occupancy` ni `platform_organization_notes` (todo va por funciones).

### 6.2 Riesgos y mitigaciones

| # | Riesgo | Probabilidad | Mitigación |
| --- | --- | --- | --- |
| 1 | Falta una columna en la lista y una pantalla falla con "permission denied" | Baja (revisado arriba) | Las pruebas e2e del CI cubren las historias de alojamientos y reservas sobre un Supabase local **con** permisos por defecto; revisar además el humo manual de la sección 8 |
| 2 | `REVOKE ALL` borra también los permisos por columna y la migración queda a medias | Baja | Un solo archivo y una sola transacción: o se aplica todo o nada. La verificación posterior compara contra el estado esperado |
| 3 | La API (PostgREST) no ve el cambio de permisos | Baja | Supabase recarga el esquema ante cambios DDL 🔎; si no, `NOTIFY pgrst, 'reload schema'` |
| 4 | Un `SELECT` embebido (`guests(full_name)`) falla | Baja | Se mantiene S sobre `guests`; cubierto por la historia de reservas |
| 5 | El trigger de protección de `guest_account_id` bloquea algo legítimo (alta de reserva, borrado de cuenta) | Media | El trigger usa `current_user`: las funciones `SECURITY DEFINER` y las acciones de claves foráneas corren como `postgres` y pasan. Hay prueba específica (sección 9) |
| 6 | Cambiar los permisos por defecto de funciones rompe una función futura | Media | Falla segura: la función queda cerrada hasta otorgarle el permiso; las migraciones ya otorgan de forma explícita |
| 7 | Error al aplicar en producción | Baja | Se verifica primero en el stack local y el CI (staging vigente, ADR 0026); backup previo; ventana tranquila (hoy casi no hay datos) |
| 8 | Se necesita volver atrás | Muy baja | Migración de reversa en la sección 10; **no recomendada** porque reabre la exposición |

## 7. SQL definitivo (los archivos son la fuente; esto es una copia)

Cada archivo está en el repositorio, sin commit, y no se aplicó en producción. Si este texto y el archivo difieren, vale el archivo.

### M1 — `supabase/migrations/20261118000001_restore_table_privileges.sql`

```sql
-- R-02, M1: restore the table privileges the earlier migrations intended, and close the existing sequences (decision D13).
--
-- Supabase grants every new table in public to anon and authenticated by default. Migration 3 revoked that once, for the
-- tables that existed then; nine tables created later (migrations 7, 8, 9 and 14.2) kept the default grants.
-- A REVOKE on a table also removes its column-level privileges, so what the migrations intended is granted again right after.
-- RLS and every policy stay as they are: this only restores the second barrier.
-- Idempotent: running it twice leaves the same state. Reversal: supabase/reversals/R_M1.sql.

revoke all on table
  public.booking_nights, public.bookings, public.guests, public.payments,
  public.platform_organization_notes, public.rates, public.unit_occupancy,
  public.unit_types, public.units
from anon, authenticated;

-- Read-only tables: every write goes through the SECURITY DEFINER functions.
grant select on
  public.booking_nights, public.bookings, public.payments,
  public.unit_occupancy, public.platform_organization_notes
to authenticated;

-- Guests are created only by the booking functions; staff may read them and correct three fields.
grant select, update (full_name, phone, email) on public.guests to authenticated;

grant select,
      insert (organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities, sort_order),
      update (name, description, max_guests, bedrooms, amenities, sort_order, status, archived_at)
  on public.unit_types to authenticated;

grant select,
      insert (organization_id, property_id, unit_type_id, name, sort_order),
      update (name, sort_order, status, archived_at)
  on public.units to authenticated;

grant select,
      insert (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights),
      update (name, period, price_minor, min_nights),
      delete
  on public.rates to authenticated;

-- The only sequence (audit_log identity) is written by SECURITY DEFINER triggers; API roles never need it.
revoke all on all sequences in schema public from anon, authenticated;
```

### M1b — `supabase/migrations/20261118000002_guard_guest_account_link.sql`

```sql
-- R-02, M1b: second barrier for guests.guest_account_id (the link between a per-organization guest row and a guest account).
--
-- After M1 the column privilege already stops the API roles from changing it; this trigger is the barrier that remains if a
-- table-wide UPDATE privilege ever comes back. Only the system may change the link.
-- SECURITY INVOKER on purpose: current_user must be the real caller. SECURITY DEFINER functions (owner postgres, for example
-- account_create_booking) and referential actions (ON DELETE SET NULL when an Auth user is deleted, which run as the table
-- owner) are allowed.
-- Reversal: supabase/reversals/R_M1b.sql.

create or replace function private.guard_guest_account_link()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.guest_account_id is distinct from old.guest_account_id
     and current_user in ('anon', 'authenticated') then
    raise exception 'guest_account_link_is_managed_by_the_system' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guests_guard_account_link on public.guests;
create trigger guests_guard_account_link
  before update of guest_account_id on public.guests
  for each row execute function private.guard_guest_account_link();

-- A new function is executable by PUBLIC by PostgreSQL's built-in default: close it, like every other private function.
-- Trigger functions need no EXECUTE at firing time (the privilege is checked when the trigger is created).
revoke all on function private.guard_guest_account_link() from public, anon, authenticated;
```

### M2 — `supabase/migrations/20261118000003_lock_default_privileges.sql`

```sql
-- R-02, M2: a new table, sequence or function must NOT be open to anon, authenticated or PUBLIC until a migration grants it.
--
-- Affects only objects created by role postgres AFTER this runs; existing objects are untouched.
-- PostgreSQL gives EXECUTE on every new function to PUBLIC by built-in default, and a schema-level REVOKE cannot remove it
-- (tested): only the global form in (b) does. That form also covers extensions installed later by postgres, so (c) keeps the
-- extensions schema reachable, as today.
-- service_role is not touched here (its defaults are closed by M2b, 20261118000006, after M3b).
-- Reversal: supabase/reversals/R_M2.sql.

-- (a) Schema-level entries that Supabase adds for public: remove anon and authenticated.
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;

-- (b) PostgreSQL gives EXECUTE on every new function to PUBLIC by built-in default. A schema-level REVOKE cannot
--     remove that (verified: functions stayed callable by anon and authenticated). Only the global form can.
alter default privileges for role postgres revoke execute on functions from public;

-- (c) The global form also covers extensions installed later by postgres: keep their functions reachable,
--     as they are today, but only in the schema Supabase uses for extensions.
alter default privileges for role postgres in schema extensions grant execute on functions to public;
```

### M3a — `supabase/migrations/20261118000004_service_role_minimum_grants.sql`

```sql
-- R-02, M3a (decision D16): explicit, minimal privileges for service_role, each one tied to a real operation of the code.
--
-- Until now service_role works only because Supabase's default privileges give it everything on every table created after
-- migration 3: a project or a test database without those defaults has no way to read the payment tables the webhook and the
-- paid-payment e-mail need. This migration states what the code really needs. It is ADDITIVE: on a database that still carries
-- Supabase's defaults it changes nothing in practice (taking away the excess is M3b, 20261118000005, a separate migration).
-- Idempotent. Reversal: supabase/reversals/R_M3a.sql.
--
-- The service-role client (src/lib/supabase/admin.ts) is used only by the Mercado Pago webhook, the hold-expiry cron, the
-- checkout and the paid-payment e-mail. It reads tables only here, and writes only through SECURITY DEFINER functions
-- (begin/finish_webhook_event, record_provider_payment, record_provider_refund, cancel_provider_link, checkout_prepare/attach/
-- discard/release/rotate_tokens, expire_held_bookings), which already have their explicit EXECUTE grants (migrations 10, 11, 12).
--
-- Reads and the columns they touch (a column in a WHERE or a join needs SELECT as well):
--   src/modules/payments/mercadopago/notifications.ts:61  payment_accounts: access_token_enc, filtered by provider and provider_user_id
--   src/modules/payments/mercadopago/notifications.ts:81  payments: id, filtered by provider_payment_id
--   src/modules/payments/paid-email.ts:25                 payment_links: booking_id, amount_minor, filtered by id
--   src/modules/payments/paid-email.ts:36                 bookings with unit_types(name, properties(name)) and guests(full_name, email); PostgREST joins
--                                                         on the composite keys (organization_id, property_id, unit_type_id) and (organization_id, guest_id)
--   src/modules/payments/paid-email.ts:40                 payments: kind, amount_minor, filtered by booking_id
-- Nothing else is granted: no refresh token, no checkout URL or provider order id, no payment reference or method.

grant select (id, booking_id, amount_minor) on public.payment_links to service_role;

grant select (id, booking_id, kind, amount_minor, provider_payment_id) on public.payments to service_role;

grant select (id, organization_id, property_id, unit_type_id, guest_id, code, status, check_in, check_out, guests_count, total_minor, currency)
  on public.bookings to service_role;

grant select (id, organization_id, property_id, name) on public.unit_types to service_role;

grant select (id, organization_id, name) on public.properties to service_role;

grant select (id, organization_id, full_name, email) on public.guests to service_role;

grant select (provider, provider_user_id, access_token_enc) on public.payment_accounts to service_role;
```

### M3b — `supabase/migrations/20261118000005_service_role_revoke_excess.sql`

```sql
-- R-02, M3b (decision D17, approved): take away from service_role what the code does not need.
--
-- A leaked service-role key (it bypasses RLS) could read and rewrite every table: ALL on 31 tables, the identity sequence, 53 functions
-- in public and 43 of the 46 in private. After this it can do only what M3a grants plus the eleven functions below.
--
-- DEPENDS ON M3a (20261118000004): this file re-grants M3a's privileges because the REVOKE below also removes column-level ones.
-- Apply it after M3a and before M2b (20261118000006). Reversal: supabase/reversals/R_M3b.sql (apply it BEFORE R_M3a).
-- The code that used to need the broad privilege is already fixed: scripts/bootstrap-owner.ts used to insert into platform_owner with
-- this key; it now only checks the account and prints the SQL for the operator to paste as postgres.
--
-- Every one of the eleven functions is SECURITY DEFINER with an empty search_path and owner postgres, so it calls the functions of
-- private with its owner's rights.

revoke all on all tables    in schema public from service_role;
revoke all on all sequences in schema public from service_role;
revoke execute on all functions in schema public from service_role;

-- Private functions: they are called by the SECURITY DEFINER functions above (which run as their owner), by RLS policies (not
-- evaluated for a role that bypasses RLS) and by triggers (EXECUTE is checked when the trigger is created, not when it fires).
-- No column default calls one. The code never calls them with this key.
revoke execute on all functions in schema private from service_role;

-- re-grant exactly what M3a grants (the revoke above also removed the column privileges)
grant select (id, booking_id, amount_minor) on public.payment_links to service_role;
grant select (id, booking_id, kind, amount_minor, provider_payment_id) on public.payments to service_role;
grant select (id, organization_id, property_id, unit_type_id, guest_id, code, status, check_in, check_out, guests_count, total_minor, currency)
  on public.bookings to service_role;
grant select (id, organization_id, property_id, name) on public.unit_types to service_role;
grant select (id, organization_id, name) on public.properties to service_role;
grant select (id, organization_id, full_name, email) on public.guests to service_role;
grant select (provider, provider_user_id, access_token_enc) on public.payment_accounts to service_role;

-- the functions the code calls with this key (by name, so the argument lists are not repeated)
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('begin_webhook_event', 'finish_webhook_event', 'record_provider_payment', 'record_provider_refund',
                         'cancel_provider_link', 'checkout_prepare', 'checkout_attach', 'checkout_discard',
                         'checkout_release', 'checkout_rotate_tokens', 'expire_held_bookings')
  loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
```

### M2b — `supabase/migrations/20261118000006_service_role_closed_defaults.sql`

```sql
-- R-02, M2b (decision D17, approved): new tables, sequences and functions created by postgres in public are closed to service_role too
-- until a migration grants them, like M2 does for anon and authenticated. Without this, M3b would be undone by the next table that
-- someone creates.
--
-- DEPENDS ON M2 (20261118000003). Apply it after M3b (20261118000005): it only makes sense once service_role has been tightened.
-- Consequence: a future migration that creates a table, sequence or function used by service_role must grant it explicitly.
-- Reversal: supabase/reversals/R_M2b.sql.

alter default privileges for role postgres in schema public revoke all on tables    from service_role;
alter default privileges for role postgres in schema public revoke all on sequences from service_role;
alter default privileges for role postgres in schema public revoke all on functions from service_role;
```

Notas:

- Después de M1, el permiso por columna de `guests` (solo tres columnas) **ya impide** modificar `guest_account_id`. El trigger de M1b es una segunda barrera por si algún día vuelve a aparecer un permiso de tabla completo.
- No se agrega ninguna política RLS nueva ni se modifica ninguna existente. No se toca la restricción anti-superposición ni la inmutabilidad de pagos.
- **`private.site_media_org(text)`** (migración 14) es la única función de `private` ejecutable por `PUBLIC`. Es un parser puro de la ruta de un archivo que las políticas de Storage ejecutan como el usuario, y nunca se otorgó a `authenticated` por nombre. Cerrarla exigiría primero otorgarla explícitamente: no forma parte de R-02. Por eso, aun con M3b, `service_role` la alcanza vía `PUBLIC` (`phase9` lo declara).

### Permisos que necesita cada flujo (cada uno justificado con código)

| Flujo | Rol | Privilegios que usa | Dónde |
| --- | --- | --- | --- |
| Panel: alojamientos, tarifas | `authenticated` | `SELECT`; `INSERT` y `UPDATE` por columna en `unit_types`, `units`, `rates`; `DELETE` en `rates`; RLS por organización | `src/modules/accommodations/actions.ts` |
| Panel: reservas, pagos, calendario, plataforma | `authenticated` | `SELECT` en `bookings`, `booking_nights`, `payments`, `unit_occupancy`, `platform_organization_notes`; el resto, por funciones `SECURITY DEFINER` | `src/modules/bookings`, `payments`, `platform` |
| Sitio público (consulta y cotización) | `anon` | `EXECUTE` de `site_content`, `site_quote`, `site_booking_lookup`; ningún permiso de tabla | `src/modules/sites/public-data.ts`, `lookup-actions.ts` |
| Cuentas de huéspedes | `authenticated` | `EXECUTE` de `create_guest_account`, `account_create_booking`, `my_guest_bookings`, `my_guest_booking`; `guest_accounts` `SELECT` y `UPDATE` de tres columnas; `guest_account_id` solo lo cambian funciones del dueño y la acción referencial | `src/modules/guest-accounts`, `sites/booking-actions.ts` |
| Checkout | `service_role` | `EXECUTE` de `checkout_prepare`, `checkout_attach`, `checkout_discard`, `checkout_release`, `checkout_rotate_tokens` | `src/modules/sites/checkout.ts`, `checkout-server.ts` |
| Webhook de Mercado Pago | `service_role` | `EXECUTE` de `begin_webhook_event`, `finish_webhook_event`, `record_provider_payment`, `record_provider_refund`, `cancel_provider_link`; `SELECT` de `payment_accounts(provider, provider_user_id, access_token_enc)` y `payments(id, provider_payment_id)` | `src/modules/payments/mercadopago/notifications.ts:50-102` |
| Mail de pago recibido | `service_role` | `SELECT` por columna de `payment_links`, `bookings`, `unit_types`, `properties`, `guests`, `payments` (las que PostgREST necesita para los joins) | `src/modules/payments/paid-email.ts:25-40` |
| Cron de vencimiento de reservas | `service_role` | `EXECUTE` de `expire_held_bookings` | `src/app/api/cron/expire-holds/route.ts` |
| Migraciones, editor SQL, tareas manuales | `postgres` | Dueño de todo | — |

Nada más usa `service_role`: las 11 funciones son `SECURITY DEFINER` con `search_path` vacío y dueño `postgres`, y llaman a las funciones de `private` con los permisos de su dueño. Por eso a `service_role` no le hace falta ninguna función de `private` (las 43 de 46 que hoy puede ejecutar) y M3b se las quita.

## 8. Verificación posterior a la aplicación (solo lectura)

**Consulta de catálogo** (la misma que usé en la auditoría). Resultado esperado para las 9 tablas:

```sql
select c.relname,
  coalesce((select string_agg(privilege_type, ',' order by privilege_type)
              from aclexplode(c.relacl) e join pg_roles r on r.oid = e.grantee where r.rolname = 'anon'), '-') as anon_tbl,
  coalesce((select string_agg(privilege_type, ',' order by privilege_type)
              from aclexplode(c.relacl) e join pg_roles r on r.oid = e.grantee where r.rolname = 'authenticated'), '-') as auth_tbl,
  coalesce((select string_agg(a.attname || ':' || coalesce((select string_agg(left(privilege_type, 3), '+' order by privilege_type)
              from aclexplode(a.attacl) e2 join pg_roles r2 on r2.oid = e2.grantee where r2.rolname = 'authenticated'), '-'), ' ' order by a.attname)
              from pg_attribute a where a.attrelid = c.oid and a.attacl is not null and a.attnum > 0), '-') as auth_cols
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' order by 1;
```

| Tabla | `anon_tbl` | `auth_tbl` | `auth_cols` |
| --- | --- | --- | --- |
| `booking_nights`, `bookings`, `payments`, `unit_occupancy`, `platform_organization_notes` | `-` | `SELECT` | `-` |
| `guests` | `-` | `SELECT` | `email:UPD full_name:UPD phone:UPD` |
| `rates` | `-` | `DELETE,SELECT` | `min_nights:INS+UPD name:INS+UPD organization_id:INS period:INS+UPD price_minor:INS+UPD property_id:INS unit_type_id:INS` |
| `unit_types` | `-` | `SELECT` | `amenities:INS+UPD archived_at:UPD bedrooms:INS+UPD description:INS+UPD kind:INS max_guests:INS+UPD name:INS+UPD organization_id:INS property_id:INS sort_order:INS+UPD status:UPD` |
| `units` | `-` | `SELECT` | `archived_at:UPD name:INS+UPD organization_id:INS property_id:INS sort_order:INS+UPD status:UPD unit_type_id:INS` |

Las otras 22 tablas deben quedar **sin cambios** (la misma consulta las muestra idénticas a hoy). Se guarda la salida antes y después como evidencia.

**Valores por defecto (M2):**

```sql
select r.rolname as owner_role, d.defaclobjtype as objtype, d.defaclacl::text as acl
from pg_default_acl d join pg_roles r on r.oid = d.defaclrole
join pg_namespace n on n.oid = d.defaclnamespace
where n.nspname = 'public' and r.rolname = 'postgres' order by 2;
```

Esperado tras M2: en `r` (tablas), `S` (secuencias) y `f` (funciones), las listas **ya no incluyen** `anon` ni `authenticated`, y existe una entrada **global** (sin esquema) que quita `EXECUTE` de `PUBLIC`. Tras M2b, tampoco `service_role` conserva defaults: la lista del rol `postgres` en `public` queda solo con `postgres` (verificado en la pila local). Antes de M2b, `service_role` sigue con los suyos. Límite verificado en Supabase local real: existen también entradas por defecto del rol `supabase_admin` en `public`, que `postgres` no puede modificar; hoy no existe ningún objeto creado por ese rol en `public`, y la prueba P15 lo detectaría.

**Humo funcional manual** (con tu sesión del panel, primero en el stack local): iniciar sesión; abrir Alojamientos; crear un tipo, una unidad y una tarifa; editar la tarifa base; crear y borrar una tarifa de temporada; abrir el calendario; abrir Reservas y el detalle de una; ver pagos de una reserva; entrar a `admin.` y abrir una organización con sus notas privadas.

## 9. Pruebas

### 9.1 Qué hay en el repositorio (sin commit)

| Archivo | Qué es |
| --- | --- |
| `supabase/tests/00_supabase_default_privileges.sql` | Reproduce los privilegios por defecto que Supabase configura en `public` (tablas, secuencias y funciones para `anon`, `authenticated` y `service_role`; sin entradas globales, así que `PUBLIC` conserva `EXECUTE`) |
| `supabase/tests/phase8_privileges.sql` | 99 comprobaciones de `anon`, `authenticated` y `PUBLIC`: tablas, columnas, funciones, secuencias, esquemas, el trigger de `guests`, los objetos futuros (tablas, secuencias, funciones), el acceso de Storage y las réplicas de lo que hace el panel |
| `supabase/tests/phase9_service_role.sql` | `service_role`: S1 (lo que el código hace, con sus 11 funciones), K (la brecha antes de M3b, solo en `until_m3a`) y S2 (todo lo demás cerrado, en `complete` y `nodefaults`) |
| `supabase/tests/lib/privilege_snapshot.sql` | Instantánea completa del catálogo (privilegios, defaults, triggers, funciones, políticas) para comparar las reversas |
| `scripts/test-db.sh` | Ejecuta los seis escenarios de abajo; carga los privilegios por defecto **antes** de las migraciones y se niega a continuar si faltan |
| `scripts/r02-migrations.test.ts` | Guardas estáticas (corren con `npm test`): hash de las 19 migraciones anteriores, las seis nuevas en orden y con su reversa, el runner lista los mismos archivos, ningún `grant all`, nada para `anon` ni `PUBLIC` salvo una excepción documentada, y `service_role` solo con `SELECT` por columna y `EXECUTE` |

Cada prueba SQL corre en una transacción que termina con `rollback`; el script usa bases descartables, solo acepta servidores locales y mantiene `ON_ERROR_STOP`.

### 9.2 Escenarios de `scripts/test-db.sh` y su resultado

Ejecutado el 2026-11-18 en PostgreSQL 17.12 local, salida 0, en poco más de un minuto.

| Escenario | Qué prueba | Resultado |
| --- | --- | --- |
| 1. complete | Las seis migraciones sobre una base con los defaults de Supabase: `phase1` a `phase9` y los cargadores | 713 comprobaciones existentes, `phase8` 99, `phase9` 73 (S1 y S2), `seed_guards` 161: todas pasan |
| 2. until_m3a | Solo M1, M1b, M2 y M3a (el estado intermedio por el que pasaría producción si se aplican de a una) | `phase1` a `phase8` pasan (713 y 99); `phase9` 20 (S1 más K) |
| 3. control | Las migraciones **anteriores** a R-02, mismos defaults: `phase8` **debe fallar** | Falla como debe (41 pasan, 58 fallan). Si pasara, el script falla: las pruebas ya no detectarían R-02 |
| 4. nodefaults | Las seis migraciones **sin** los defaults de Supabase: lo que el diseño garantiza por sí solo | `phase8` 99 y `phase9` 73 pasan |
| 5. reversas | Cada migración hacia adelante, cada reversa hacia atrás, comparando la instantánea del catálogo; ida, vuelta e ida; aplicar dos veces | 14 comprobaciones pasan |
| 6. mutaciones | 16 copias deliberadamente rotas: cada una debe hacer fallar su archivo en la comprobación esperada | Las 16 detectadas |

Las 16 mutaciones: `TRUNCATE` en `rates`, `UPDATE` completo en `guests`, sin el trigger de `guest_account_id`, `EXECUTE` de `checkout_prepare` para `anon`, `SELECT` en `payments` para `anon`, defaults abiertos de tablas a `anon`, de funciones a `PUBLIC` y de secuencias a `authenticated`, la función de Storage sin acceso para `authenticated`, `service_role` sin una columna que necesita (sin los defaults de Supabase), `service_role` que vuelve a leer el token de refresco, que gana una función del código no usada o una función de `private`, que pierde una de las 11 funciones, tablas nuevas abiertas a `service_role` (M2b deshecha) y, en el estado intermedio, `service_role` que pierde una tabla que M3b todavía no le quita.

**Qué se prueba en cada estado.** Antes de M2b (`until_m3a`), `phase8` P11b, P11d y P12c afirman que `service_role` conserva los defaults en objetos nuevos; después (`complete`, `nodefaults`) afirman que quedan cerrados. `phase9` S2 se afirma donde M3b está aplicada; en `until_m3a` las comprobaciones K declaran la brecha de ese estado. Ninguna prueba se omitió ni se redujo para lograr el verde: `phase8` pasó de 96 a 99 comprobaciones y `phase9` conserva sus 73.

### 9.3 Funciones de `private` y Storage

M3b quita a `service_role` el `EXECUTE` de las 43 funciones de `private` que hoy puede ejecutar (de 46). Las 11 funciones del código son `SECURITY DEFINER`, con `search_path` vacío y dueño `postgres`, así que llaman a esas funciones con los permisos de su dueño: `phase9` S1 las ejecuta las 11 como `service_role` tras M3b y la API real las acepta. **`private.site_media_org(text)` conserva el acceso que las políticas de Storage necesitan**: es la única función de `private` abierta a `PUBLIC` (nunca se otorgó a `authenticated` por nombre); M3b no la toca, `phase8` P16 comprueba que `authenticated` la ejecuta (y una mutación lo vigila) y `phase9` S2 declara que `service_role` solo la alcanza por `PUBLIC`.

### 9.4 Validación en Supabase local real

Sobre una pila local nueva, creada para esta etapa (CLI 3.2.0, PostgreSQL 17, GoTrue, PostgREST y Kong reales), con **las 25 migraciones aplicadas por el CLI** (las 19 anteriores y las seis de R-02).

| Prueba | Resultado |
| --- | --- |
| Catálogo de la pila | `anon` sin permisos en las 9 tablas; los defaults de `postgres` en `public` quedan solo con `postgres` (sin `anon`, `authenticated` ni `service_role`) y con la entrada global que quita `EXECUTE` de `PUBLIC`; `service_role` ejecuta 11 funciones de `public`, 1 de `private` (la de Storage, por `PUBLIC`) y no tiene `SELECT` de tabla completa en ninguna |
| E2E (30 pruebas del panel) | **30 de 30** en una pila limpia, con las seis migraciones aplicadas por el CLI |
| Sondas por la API real (44 comprobaciones) | **Todas pasan:** `anon` rechazado en las 9 tablas y en las funciones de servicio; las 11 funciones de `service_role` y sus lecturas por columna (incluido el embed de PostgREST) funcionan; lo que el código no usa da 403 (token de refresco, `organizations`, `audit_log`, `platform_owner`, `memberships`, columnas de `payments` y `payment_links` que no se leen, `my_permissions`); alta de usuario de huésped en GoTrue, `create_guest_account` y cambio de `guest_account_id` rechazado |
| Mail de pago recibido, contra PostgREST real y un Resend falso | 3 de 3 |
| Borrado real de un usuario por GoTrue con un huésped vinculado | Cascada y `SET NULL` sin que el trigger lo bloquee |
| Validaciones previas sobre otra pila | Con M1 a M3a por el CLI y M3b y M2b aplicadas con `psql`: E2E 30 de 30 en el estado base y en una pila limpia con D17; un intento sobre una pila ya usada falló (4 pruebas y 20 sin correr) por datos del E2E anterior (por ejemplo, el factor MFA del dueño de la plataforma ya enrolado), no por D17; otro intento falló al abrir el navegador de Playwright, un problema del entorno |

**Lo que estas pruebas no cubren:** el webhook y el cron se ejercitaron llamando a las funciones por la API, no con un evento real de Mercado Pago ni con el planificador de Vercel; el checkout completo (con Mercado Pago) y una reserva real de huésped por el sitio público no se ejecutaron de punta a punta.

### 9.5 Comprobaciones del propio script

`scripts/test-db.sh` se niega (salida 1) si el archivo de privilegios por defecto está vacío, no incluye a `service_role` o no incluye las secuencias de `anon`; rechaza bases no locales antes de llamar a `psql` (cubierto por `scripts/local-only.test.ts`).

## 10. Reversa (solo si hiciera falta)

Las reversas están en `supabase/reversals/` (ver su `README.md`). **Nada las aplica.** `scripts/test-db.sh` las prueba: aplica las seis migraciones en orden y después las reversas en orden inverso, y compara una instantánea completa del catálogo con el estado anterior a cada paso (14 comprobaciones, todas pasan).

Orden, la última aplicada primero: `R_M2b`, `R_M3b`, `R_M3a`, `R_M2`, `R_M1b`, `R_M1`. `R_M3b` va antes de `R_M3a`.

```sql
-- REVERSAL of M1b (20261118000002): removes the guard on guests.guest_account_id. Apply before R_M1.
drop trigger if exists guests_guard_account_link on public.guests;
drop function if exists private.guard_guest_account_link();
```

```sql
-- REVERSAL of M1 (20261118000001). It REOPENS the exposure described in R-02: only with the owner's explicit authorization.
-- Restores the state of a project that carries Supabase's default privileges. Apply after R_M1b.
grant all on table public.booking_nights, public.bookings, public.guests, public.payments, public.rates,
  public.unit_occupancy, public.unit_types, public.units to anon, authenticated;
-- the notes table never had INSERT or UPDATE for authenticated (migration 14.3 revoked them): they are not restored
grant all on table public.platform_organization_notes to anon, authenticated;
revoke insert, update on public.platform_organization_notes from authenticated;
grant all on all sequences in schema public to anon, authenticated;
```

```sql
-- REVERSAL of M2 (20261118000003): puts back Supabase's default privileges for anon and authenticated, and PostgreSQL's built-in
-- EXECUTE for PUBLIC on new functions.
alter default privileges for role postgres in schema public grant all on tables    to anon, authenticated;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated;
alter default privileges for role postgres grant execute on functions to public;                       -- resets the global entry
alter default privileges for role postgres in schema extensions revoke execute on functions from public; -- removes the exception entry
```

```sql
-- REVERSAL of M2b (20261118000006): new objects get Supabase's default privileges for service_role again.
alter default privileges for role postgres in schema public grant all on tables    to service_role;
alter default privileges for role postgres in schema public grant all on sequences to service_role;
alter default privileges for role postgres in schema public grant all on functions to service_role;
```

```sql
-- REVERSAL of M3a (20261118000004): removes the column-level grants it added. On a database with Supabase's defaults service_role
-- still has ALL on those tables through the defaults, so nothing it can do today is removed.
revoke select (id, booking_id, amount_minor) on public.payment_links from service_role;
revoke select (id, booking_id, kind, amount_minor, provider_payment_id) on public.payments from service_role;
revoke select (id, organization_id, property_id, unit_type_id, guest_id, code, status, check_in, check_out, guests_count, total_minor, currency)
  on public.bookings from service_role;
revoke select (id, organization_id, property_id, name) on public.unit_types from service_role;
revoke select (id, organization_id, name) on public.properties from service_role;
revoke select (id, organization_id, full_name, email) on public.guests from service_role;
revoke select (provider, provider_user_id, access_token_enc) on public.payment_accounts from service_role;
```

```sql
-- REVERSAL of M3b (20261118000005): gives service_role back what it had before. Apply BEFORE R_M3a.
-- Restores the state measured in production on 2026-11-17: ALL on every table and sequence in public, EXECUTE on every function in
-- public, and EXECUTE on the functions of private that migrations 2 to 11 granted by name. The functions of private created
-- afterwards were never granted to service_role by name, so they are taken out again below (site_media_org stays reachable through
-- PUBLIC, as before).
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
grant execute on all functions in schema private to service_role;
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'private'::regnamespace
       and p.proname in ('payment_state', 'require_fresh_mfa', 'require_strict_mfa', 'guard_guest_account_link', 'site_media_org')
  loop
    execute format('revoke execute on function %s from service_role', f);
  end loop;
end $$;
```

Límites: probadas en PostgreSQL 17 local sin datos de negocio y sobre un estado de producción reproducido (si ese estado cambia, hay que repetirlas); no se probaron con `supabase_admin`. `R_M1` reabre la exposición: solo con tu autorización expresa. Si una pantalla legítima falla, **la solución correcta es otorgar el permiso puntual que falta** (una migración nueva), no revertir todo.

## 11. Decisiones pendientes y siguientes pasos

**Aprobadas:** D13, D16 y D17. **D14** queda como está. **Autorizado el 2026-11-18:** implementar y probar todo localmente, sin commit y sin tocar ningún servicio remoto.

**Pendientes de tu decisión** (ninguna se aplicó en producción):

| ID | Decisión | Recomendación |
| --- | --- | --- |
| C-1 | Crear los commits locales de R-02 (el plan está en el informe de esta etapa) | Sí, en cuatro commits |
| A-1 | ¿Aprobás aplicar M1 en producción? Cierra las 9 tablas y las secuencias | Sí, primero |
| A-2 | ¿Aprobás M1b (el trigger de `guest_account_id`)? | Sí, justo después de M1 |
| A-3 | ¿Aprobás M2 (defaults globales de `postgres`, con la excepción de `extensions`)? Falla cerrado, pero una migración futura debe otorgar permisos de forma explícita | Sí |
| A-4 | ¿Aprobás M3a (lecturas por columna de `service_role`)? Es aditiva | Sí |
| A-5 | ¿Aprobás M3b y M2b en producción? Exigen M3a antes; M2b va después de M3b | Sí, una vez aplicada y verificada M3a |
| D9 | Momento de aplicar: ADR 0026 define el staging local como único entorno; Supabase Free no hace backups automáticos | Esperar a la revisión y a un export manual previo |
| M-1 | Cómo aplicar en producción: editor SQL de Supabase o `apply_migration`. Cualquiera agrega entradas al historial de `alojar-dev`, que ya difiere del repo | Editor SQL, una por vez, anotando las versiones |

**Orden de aplicación propuesto en producción, cada paso con tu "ok":** backup (export manual) → M1 → verificación de catálogo (sección 8) → M1b → M2 → M3a → M3b → M2b → verificación y sondas por la API real.

## 12. Lo que esta corrección no resuelve

- No cambia RLS ni funciones. No hace falta: se verificó que están bien.
- No limita abuso de las funciones públicas ni agrega anti-bots (Fases A y E).
- No reconcilia el historial de migraciones: ADR 0026 deja el historial de producción como está (`ADR_STAGING.md` quedó superado en esto).
- No cubre tablas que se creen en el futuro, salvo por M2 y por la prueba P11.
- Límites de la validación: nada se aplicó en producción ni en `picadito`; el webhook, el cron y el checkout completo no se ejercitaron con eventos reales de Mercado Pago ni con el planificador de Vercel; M2 no alcanza objetos que cree `supabase_admin` en `public` (hoy no hay ninguno; P15 lo detectaría); `private.site_media_org(text)` sigue abierta a `PUBLIC` a propósito; no se probó con datos de producción.
