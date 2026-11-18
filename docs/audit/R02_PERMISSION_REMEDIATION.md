# R-02 — Plan de corrección de permisos de tablas

**Estado: BORRADOR. La migración de este documento NO se ejecutó, ni en producción ni en ninguna base de prueba.** Fecha: 2026-11-17 · Rama: `claude/lagunear-project-audit-41vuae`.
Depende de: `AUDITORIA_INTEGRAL_LAGUNEAR.md` (hallazgo R-02). Se ejecuta recién en la Fase C, con tu aprobación explícita.

> **Actualización M3 (2026-11-18):** donde este documento dice "staging", léase el staging vigente según `docs/decisions/0026-staging-and-release-flow.md`: **Supabase local con los permisos por defecto + CI/E2E**. No existe un staging alojado ni un segundo proyecto de Supabase. Las migraciones de producción se aplican a mano, de a una y con tu aprobación. Las decisiones técnicas y de seguridad de R-02 (qué se revoca, qué se vuelve a otorgar, M2, el trigger, las pruebas) **no cambian**.

## 1. Resumen para el dueño del producto

**Qué pasa.** En la base de datos real, nueve tablas de reservas, pagos y tarifas tienen todos los permisos abiertos para dos "roles" de la API: los visitantes sin sesión (`anon`) y los usuarios con sesión (`authenticated`). No era la intención: las migraciones pedían permisos mínimos, por columna.

**Por qué ocurre.** Supabase, al crear una tabla nueva, le da todos los permisos a esos roles por defecto. La primera migración los quitó una sola vez, y las tablas creadas después los heredaron. Las pruebas del repositorio corren en una base que **no** simula ese comportamiento, así que no lo vieron.

**Qué no pasa.** No hay fuga de datos hoy. Cada tabla tiene además **RLS** (reglas por fila) y esa barrera sigue funcionando: la comprobé con un experimento local. Lo que falta es la segunda barrera.

**Qué propongo.** Una migración que (1) quita esos permisos, (2) devuelve exactamente los que las migraciones originales querían, (3) cambia el comportamiento por defecto para que no vuelva a pasar con tablas futuras, y (4) agrega un seguro para una columna delicada (`guests.guest_account_id`). Más pruebas nuevas que reproducen los permisos reales de Supabase.

**Qué te pido.** Aprobación del plan, y cuatro decisiones (sección 11). Recomiendo no aplicar nada en producción antes de verificarlo en el staging vigente (Supabase local con los permisos por defecto + CI/E2E) y de tener un backup.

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
| `service_role` | Clave de servidor (checkout, webhook, cron) | **Sin cambios** |
| `postgres` (dueño) y SQL editor del panel de Supabase | Administración | **Sin cambios** |
| Funciones `SECURITY DEFINER` (reservas, pagos, disponibilidad) | Escriben las tablas en nombre del usuario | **Sin cambios**: usan los permisos del dueño |
| Triggers de auditoría e integridad | Internos | **Sin cambios** |
| `supabase_auth_admin`, `dashboard_user` y otros de Supabase | Servicios internos | No tocados |

## 5. Tratamiento de `ALTER DEFAULT PRIVILEGES`

**Qué es.** Es la regla que dice "toda tabla nueva en `public` nace con estos permisos". Hoy dice "dárselos todos a `anon`, `authenticated` y `service_role`". Mientras no se cambie, **cada tabla nueva repite el problema** si alguien olvida el `revoke`.

**Propuesta (migración separada, M2).**

- Quitar a `anon` y `authenticated` los permisos por defecto sobre **tablas** nuevas del dueño `postgres` en `public`.
- Quitar a `anon`, `authenticated` y `PUBLIC` el `EXECUTE` por defecto sobre **funciones** nuevas (hoy todas las migraciones lo revocan a mano con `revoke all on function … from public, anon`).
- **No tocar** `service_role`.
- **Secuencias:** dejarlas como están. Hoy solo hay una identidad (`audit_log`) y no depende de estos permisos. Decisión opcional (D13).

**Alcance real.** Solo afecta a objetos que cree el rol `postgres` **después** del cambio. Los objetos existentes no cambian. Las entradas por defecto del rol `supabase_admin` (objetos internos de Supabase) no se tocan.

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

## 7. Migración propuesta (BORRADOR — no ejecutar)

Archivos propuestos, con fecha de ejemplo (la real se fija al momento de ejecutar; siguen la convención `AAAAMMDD00000N_nombre.sql`):

- **M1** `20261118000001_restore_table_privileges.sql`: corrige las 9 tablas y agrega el seguro de `guests`.
- **M2** `20261118000002_lock_default_privileges.sql`: cambia los permisos por defecto. Separada de M1 para aislar el riesgo y poder revertirla sola.

### M1 — `20261118000001_restore_table_privileges.sql`

```sql
-- R-02: restore the table privileges the migrations intended.
-- Supabase grants every new table in public to anon and authenticated by default. Migration 3 revoked that once,
-- for the tables that existed then; the nine tables below were created later and kept the default grants.
-- REVOKE on a table also removes the column-level privileges, so everything is granted again right after.
-- Idempotent: running it twice leaves the same state.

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

-- Second barrier for guests.guest_account_id (links a guest row to a guest account).
-- Only the system may change it. SECURITY INVOKER on purpose: current_user must be the real caller.
-- SECURITY DEFINER functions and referential actions run as postgres and are allowed.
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
```

### M2 — `20261118000002_lock_default_privileges.sql`

```sql
-- R-02, part 2: a new table or function must NOT be open to anon/authenticated until a migration grants it.
-- Affects only objects created by role postgres after this runs. Existing objects are untouched.
-- service_role keeps its defaults.

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated, public;

-- Sequences are left as they are (decision D13).
```

Notas sobre el borrador:

- `current_user` dentro de un trigger `SECURITY INVOKER` es el rol que ejecuta la sentencia: `authenticated` para un usuario de la API, `postgres` dentro de una función `SECURITY DEFINER`. Las acciones de claves foráneas (`on delete set null` al borrar un usuario de Auth) corren con el dueño de la tabla. **Hay que probarlo** (sección 9).
- Después de M1, el permiso por columna de `guests` (solo tres columnas) **ya impide** modificar `guest_account_id`. El trigger es una segunda barrera por si algún día vuelve a aparecer un permiso de tabla completo.
- No se agrega ninguna política RLS nueva ni se modifica ninguna existente.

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

Esperado: en `r` (tablas) y `f` (funciones), las listas **ya no incluyen** `anon` ni `authenticated`; `service_role` sigue.

**Humo funcional manual** (con tu sesión del panel, primero en el stack local): iniciar sesión; abrir Alojamientos; crear un tipo, una unidad y una tarifa; editar la tarifa base; crear y borrar una tarifa de temporada; abrir el calendario; abrir Reservas y el detalle de una; ver pagos de una reserva; entrar a `admin.` y abrir una organización con sus notas privadas.

## 9. Pruebas que reproducen los permisos reales de Supabase

**Por qué hacen falta.** Las 713 comprobaciones actuales pasan porque `supabase/tests/00_local_supabase_stub.sql` crea los roles sin los permisos por defecto de Supabase. Es una prueba de un mundo que no existe en producción.

### 9.1 Cambios de infraestructura de pruebas (propuestos; son cambios de código de pruebas, requieren aprobación)

| Cambio | Archivo | Qué hace |
| --- | --- | --- |
| Agregar los permisos por defecto de Supabase **antes** de las migraciones | nuevo `supabase/tests/00_supabase_default_privileges.sql` (se carga justo después del stub) | `alter default privileges in schema public grant all on tables, functions, sequences to anon, authenticated, service_role` |
| Ejecutarlo en el flujo | `scripts/test-db.sh` | Una línea más, entre el stub y las migraciones |
| Nuevas pruebas de permisos | nuevo `supabase/tests/phase8_privileges.sql` | Lista de abajo |

El CI (`npm run test:db`) las toma sin cambios en `ci.yml`.

### 9.2 Pruebas (nuevas, a escribir)

| ID | Qué verifica | Resultado esperado |
| --- | --- | --- |
| P1 | `anon` no tiene **ningún** permiso de tabla en `public` (catálogo) | 0 filas |
| P2 | Los permisos de tabla de `authenticated` en `public` coinciden **exactamente** con una lista permitida (tabla, permiso), en ambos sentidos | Diferencia vacía |
| P3 | Permisos por columna de `guests`, `unit_types`, `units`, `rates` = los de la sección 3 | Iguales |
| P4 | Para cada una de las 9 tablas, `anon` hace `select` → `permission denied` | Pasa (hoy da 0 filas) |
| P5 | Para cada una de las 9 tablas, `authenticated` no puede `insert`/`update`/`delete` directo donde no corresponde | `permission denied` |
| P6 | `authenticated` **no** puede `truncate` ninguna de las 9 | `permission denied` |
| P7 | `authenticated` no puede actualizar `guests.guest_account_id` (permiso por columna) | `permission denied` |
| P8 | **Con un permiso de tabla completo concedido artificialmente** (dentro de la prueba, con rollback), el trigger igual rechaza el cambio de `guest_account_id` | Error `guest_account_link_is_managed_by_the_system` |
| P9 | `account_create_booking` sigue vinculando la cuenta (función `SECURITY DEFINER`) | Pasa (ya cubierto por `phase7`; se mantiene) |
| P10 | Borrar el usuario de Auth de una cuenta de huésped pone `guest_account_id` en `NULL` sin que el trigger lo bloquee | Pasa |
| P11 | Una tabla de prueba creada **después** de M2 no queda con permisos para `anon` ni `authenticated` (se crea y se borra dentro de la prueba) | 0 filas |
| P12 | Una función de prueba creada después de M2 no es ejecutable por `anon` ni `PUBLIC` | `false` |
| P13 | Las 3 funciones públicas (`site_content`, `site_quote`, `site_booking_lookup`) siguen ejecutables por `anon` | `true` |
| P14 | Las funciones solo de servicio (`checkout_*`, `record_provider_*`, `site_create_booking`, `expire_held_bookings`, `begin/finish_webhook_event`) **no** son ejecutables por `anon` ni `authenticated` | `false` |

### 9.3 Criterio de éxito

- Las 713 comprobaciones existentes **y** las 28 que hoy fallan bajo los permisos de Supabase pasan con el stub nuevo.
- Las pruebas nuevas (P1 a P14) pasan.
- `npm run test:e2e` (CI) sigue verde: es la prueba de regresión funcional de las escrituras del panel.
- Las pruebas nuevas **fallan** si se quita M1 (se comprueba corriéndolas sin la migración).

## 10. Reversa (solo si hiciera falta)

No se recomienda volver a abrir la exposición. Si una pantalla legítima falla, **la solución correcta es otorgar el permiso puntual que falta** (una migración nueva), no revertir todo.

Reversa técnica de M1 (reabre el desvío; **solo con tu autorización expresa**):

```sql
grant all on table
  public.booking_nights, public.bookings, public.guests, public.payments,
  public.platform_organization_notes, public.rates, public.unit_occupancy,
  public.unit_types, public.units
to anon, authenticated;
drop trigger if exists guests_guard_account_link on public.guests;
```

Reversa de M2:

```sql
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated;
```

## 11. Plan de ejecución y decisiones

**Orden propuesto.**

1. **Aprobación de este plan** (hoy).
2. **Validación local** del borrador en una base descartable, con los permisos por defecto de Supabase: **no la ejecuté porque pediste no ejecutar la migración.** Te pido autorización explícita para hacerlo (D8). No toca ningún servicio ni el repositorio.
3. Escribir las pruebas de la sección 9 y los dos archivos de migración en una rama, con tu aprobación (Fase C).
4. Verificar **primero en el staging vigente** (Supabase local + CI/E2E; no requiere un proyecto alojado). Verificación de la sección 8.
5. **Backup de producción** verificado. Aplicar M1 en producción con tu "ok", verificar, y recién después M2.
6. Registrar la evidencia.

**Si querés adelantar la corrección sin esperar a la verificación local y al backup:** es técnicamente posible porque la base casi no tiene datos, pero **no lo recomiendo**: se saltearía la regla 23 y el backup, y sería la primera migración sin red de contención. Es una decisión tuya (D9).

**Decisiones que necesito de vos para este tema.**

| ID | Decisión | Mi recomendación |
| --- | --- | --- |
| D8 | ¿Autorizás validar el borrador en una base local descartable? | Sí |
| D9 | ¿Esperar a la verificación en el staging vigente (local + CI/E2E) y al backup para aplicar, o aplicar antes? | Esperar |
| D13 | ¿Cambiar también los permisos por defecto de secuencias? | No, dejarlo |
| D14 | `guests`: ¿mantener el permiso de actualizar `full_name`, `phone` y `email`, o quitarlo hasta que exista una pantalla que lo use? (hoy ningún código lo usa) | Mantenerlo (es el diseño original); revisar cuando haya pantalla |

## 12. Lo que esta corrección no resuelve

- No cambia RLS ni funciones. No hace falta: se verificó que están bien.
- No limita abuso de las funciones públicas ni agrega anti-bots (Fases A y E).
- No reconcilia el historial de migraciones: ADR 0026 deja el historial de producción como está (`ADR_STAGING.md` quedó superado en esto).
- No cubre tablas que se creen en el futuro, salvo por M2 y por la prueba P11.
