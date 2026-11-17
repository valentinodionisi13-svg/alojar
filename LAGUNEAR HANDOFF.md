# LAGUNEAR_HANDOFF.md

Documento de transferencia para una nueva instancia de Claude que trabajará en Claude Code sobre el repositorio.
Redactado el 2026-11-17 a partir de la conversación con el dueño del producto y de la lectura de `CLAUDE.md`, `docs/` y la lista de archivos del repositorio. **No se ejecutó ni se modificó nada para escribirlo.**

## Cómo leer las etiquetas de estado

| Etiqueta | Significado |
| --- | --- |
| CONFIRMADO | Lo dijo el dueño del producto o consta en `CLAUDE.md` / ADR aceptado. |
| IMPLEMENTADO | Documentado como construido en `docs/` o en la conversación. No lo re-verifiqué contra el código para este documento: **contrastalo con el repo**. |
| PENDIENTE | Decidido o pedido, sin construir. |
| PROPUESTO | Escrito como propuesta, sin aprobación. |
| DESCONOCIDO | No lo sé o no pude comprobarlo. |

Regla de oro: si este documento y el código real discrepan, manda el código. Avisá la discrepancia al dueño.

---

## 1. Persona, forma de trabajo y visión

- **Dueño del producto:** Valen (Valentino), diseñador gráfico, editor de video y community manager freelance en Argentina. **No programa** (CONFIRMADO). Decide el producto y aprueba cada fase.
- **Idioma:** inglés para código, tablas, archivos, commits y documentación técnica. **Español para la interfaz (locale por defecto `es`) y para toda explicación al dueño** (CLAUDE.md).
- **Estilo de explicación:** español claro, sin jerga, con pasos concretos cuando algo deba hacerse a mano. Prefiere recibir varios archivos en un solo mensaje. Quiere que lo que se escriba para él suene directo, sin tono de IA.
- **Producto:** SaaS multiempresa para administrar alojamientos turísticos (cabañas, complejos, hoteles, departamentos, hostels). Nombre de trabajo y marca: **Lagunear**, dominio `lagunear.com.ar`. El nombre sale de `src/config/brand.ts` (no se hardcodea).
- **Negocio:** vende el sistema a dueños de alojamientos por planes según tamaño. **Precios finales y posible comisión por reserva: DESCONOCIDO / sin definir.** Mercado inicial Argentina, con interés en escalar a otros países. Opera una sola persona (producto, diseño, ventas, soporte por WhatsApp).
- **Reunión:** el dueño tenía una reunión el miércoles 2026-11-18 para mostrar el producto.

## 2. Arquitectura técnica y stack (CONFIRMADO)

Una sola aplicación Next.js y un solo proyecto Supabase atienden a todas las organizaciones (monolito modular, ADR 0001).

- Next.js 16 (App Router, Cache Components, `src/proxy.ts`), TypeScript estricto. **Esta versión de Next difiere de las antiguas: leer `AGENTS.md` y `node_modules/next/dist/docs/` antes de escribir código Next.**
- Supabase: Postgres, Auth, Storage. Vercel para hosting. Tailwind, next-intl, Zod, Vitest, pruebas SQL.
- Integraciones: Mercado Pago, Resend, Cloudflare Turnstile. Fases futuras previstas en CLAUDE.md: shadcn/ui, Playwright.
- Comandos: `npm run dev|build|lint|typecheck`, `npm test` (Vitest), `npm run test:db` (SQL contra Postgres plano con `DATABASE_ADMIN_URL`, siempre con rollback), `npm run bootstrap-owner`.
- Mapa de documentación: `docs/architecture/overview.md`, `docs/database/schema.md`, `docs/security/checklist.md`, `docs/decisions/` (ADR), `docs/roadmap/phases.md`. Hay `docs/modules/<módulo>.md` que CLAUDE.md manda leer antes de tocar un módulo (**no listé su contenido**).

### Hosts y enrutamiento (`src/lib/hosts.ts`, `src/proxy.ts`, ADR 0013)

| Host | Área | Prefijo interno | Acceso |
| --- | --- | --- | --- |
| `lagunear.com.ar` (y `www`) | Portada pública, raíz del producto | ninguno | Público. Los prefijos internos `/platform`, `/dashboard`, `/sites`, `/guest` devuelven 404 en este host |
| `app.` | Panel del anfitrión | `/dashboard` | Miembro autenticado |
| `cuenta.` | Panel del huésped | `/guest` | Huésped autenticado; solo el login queda público |
| `admin.` | Dueño de la plataforma | `/platform` | Un solo dueño, MFA (aal2). Cualquier otro: 404 |
| `<nombre>.lagunear.com.ar` | Sitio público de un alojamiento | `/sites/<dominio>` | Público |

El proxy resuelve el área por el header `Host`, reescribe al prefijo interno y filtra los hosts autenticados antes de renderizar. Hosts desconocidos, reservados o anidados: 404. **El subdominio identifica contexto, nunca es una frontera de seguridad.** Subdominios reservados: lista en `src/config/brand.ts` (`reservedSubdomains`) y duplicada en la base (`cuenta` agregado en la migración de cuentas de huésped).

Capas: presentación (`src/app/...`), aplicación (server actions y route handlers: Zod, luego `requirePermission()`, luego módulo), dominio (`src/modules/<nombre>` con `index.ts` público), datos (Postgres: RLS, constraints, triggers, funciones SQL), integraciones (`src/integrations/*`).

Módulos en `src/modules`: `access`, `accommodations`, `auth`, `bookings`, `guest-accounts`, `home`, `payments`, `platform`, `properties`, `settings`, `sites`, `users`. Utilidades en `src/lib`: `auth`, `email`, `errors`, `hosts`, `logger`, `slug`, `supabase`, `theme`, `turnstile`.

## 3. Reglas que no se deben romper (CLAUDE.md, CONFIRMADO)

1. Toda tabla de negocio: `organization_id`, RLS y prueba de fuga.
2. Nunca aceptar `organization_id` del cliente: se deriva de sesión o host.
3. Toda server action: Zod, luego `requirePermission()`, luego lógica.
4. Solo las funciones SQL de disponibilidad escriben `unit_occupancy`. La restricción `no_overlap` no se cambia sin ADR.
5. Inventario individual y por cupo comparten un motor: cupo = filas "slot" en `units`. Sin contadores por noche. Una estadía no cruza dos slots salvo `allow_split_stays`.
6. Dinero: enteros en unidades menores + código de moneda. Nunca floats.
7. Estadías: `daterange [check_in, check_out)`. Fechas sin hora.
8. `payments` (huéspedes) y `billing` (suscripciones SaaS) no comparten tablas ni código.
9. Pagos inmutables: se corrigen con asiento inverso.
10. Webhooks: verificar firma, idempotencia por id de evento, re-consultar al proveedor.
11. El cliente service-role solo se importa desde `lib/supabase/admin.ts`, y solo por plataforma, webhooks y jobs (lo impone ESLint).
12. Dueño de plataforma: exactamente una cuenta, en `platform_owner` (una fila). Verificada en proxy, servidor y base, con MFA aal2. Sin segundo admin, sin delegación, sin impersonación. Nunca referenciar su email en el código.
13. Los roles de organización nunca dan acceso a la plataforma; la cuenta dueña nunca tiene membresía.
14. Los huéspedes reservan con cuenta verificada de Lagunear (ADR 0024). La identidad de huésped vive aparte de los usuarios de panel: tabla propia, cookie de sesión propia, sin membresías, sin acceso a `app` ni `admin`.
15. Límites y precios de planes son datos (`plans`, `plan_features`). Nunca hardcodeados.
16. Nombre del producto, dominios y remitentes salen de `src/config/brand.ts`.
17. Textos de UI en `messages/<locale>.json` (hoy solo `es.json`). Sin texto traducible hardcodeado.
18. Los módulos se importan entre sí solo por `index.ts` (lo impone ESLint).
19. Sin código arbitrario de clientes en sitios públicos.
20. Migraciones versionadas en `supabase/migrations`. Nunca editar una aplicada.
21. Los logs no llevan datos personales ni financieros: solo `lib/logger.ts`.
22. Sin dependencias, módulos o features fuera del roadmap sin preguntar.
23. Nada está terminado hasta pasar pruebas y verificarse en staging.

Acuerdo de trabajo: se trabaja por fases (`docs/roadmap/phases.md`); no se empieza una fase sin aprobación explícita. Decisión arquitectónica nueva: proponerla, explicar la consecuencia, escribir ADR en `docs/decisions/` y esperar aprobación. Requisito de negocio indefinido: preguntar, no inventar.

Reglas implícitas pedidas por el dueño en la conversación (CONFIRMADO): los push a `main` despliegan solos a producción, así que **se pide un "ok" explícito antes de commitear/pushear**; las migraciones se aplican a la base real solo con su ok.

## 4. Funcionalidades y estado real

Fuente: `docs/roadmap/phases.md` y la conversación. **IMPLEMENTADO = según esa documentación; verificar en código.**

### Fase 1 – Núcleo SaaS (IMPLEMENTADO, "en progreso" en el roadmap)
Organizaciones, usuarios, roles y permisos (catálogo, roles de sistema), tres planes con límites provisionales (`starter`, `professional`, `business`), invitaciones, auditoría append-only, panel de plataforma (organizaciones, planes solo lectura, auditoría), diseño visual aplicado. Criterio de cierre: cada criterio de aceptación demostrado en staging.

### Fase 2 – Alojamientos (IMPLEMENTADO excepto fotos por tipo, ver Fase 5)
Tipos de unidad (individual o por cupo), unidades, tarifas base + temporadas, bloqueos manuales, calendario semanal y mensual (mes es el default). Precios por cantidad de huéspedes: **fuera de alcance**.

### Fase 3 – Motor de reservas (IMPLEMENTADO)
Huéspedes por organización (`guests`, sin vínculo con usuarios de panel), estados confirmada / check-in / check-out / cancelada (más `pending_payment` desde Fase 5), precio como suma de cada noche (`booking_nights`) con total manual opcional, cancelar libera fechas y conserva el registro. Funciones: `quote_stay`, `create_booking`, `set_booking_status`, `cancel_booking`.

### Fase 4 – Pagos (IMPLEMENTADO con una salvedad grande)
Registro manual, seña como porcentaje por propiedad (`properties.deposit_percent`), pagos inmutables con reversas (`record_payment`, `reverse_payment`). **Mercado Pago: construido y probado SOLO con respuestas simuladas** (ADR 0018); migración aplicada a la base de desarrollo; **la prueba real de punta a punta sigue pendiente** (necesita dominio https y variables en Vercel; detalles de firma y respuesta OAuth sin verificar).

### Fase 5 – Sitios públicos (IMPLEMENTADO)
Seis plantillas cerradas (Cabañas, Costa, Urbano, Hostel, Departamentos, Hotel boutique), color y tipografía personalizables, editor de sitio, ajustes de pago (formas de pago, alias, WhatsApp, seña o total, horas de retención), búsqueda de disponibilidad con precio por estadía, página de reserva `/reservar`, reservas en espera con liberación automática (`private.release_expired_holds`, job `/api/cron/expire-holds` diario con `CRON_SECRET`, además de liberación perezosa en cada lectura de disponibilidad), consulta por código (`/consultar`, código + últimos 4 dígitos del teléfono), logo/portada/galería/fotos por alojamiento (ADR 0021, bucket público `site-media`, cuota por `storage_mb` del plan), mail de "reserva recibida" por Resend REST (sin clave = sin mail) y de "pago recibido" tras el webhook. **Pendientes:** limpieza de fotos huérfanas; límite por IP en el borde; dominios propios (no servidos); fotos reales en lugar de dibujos de ejemplo en algunos casos.

### Fuera de la lista original, acordado (IMPLEMENTADO)
Rediseño visual "Pino y naranja" con tema claro/oscuro (enmienda del ADR 0014), guía de primeros pasos, resumen de hoy, calendario compacto y próximas llegadas/salidas, panel de plataforma con tablero y registros manuales de cobro y notas privadas (ADR 0022), anti-bots Turnstile (ADR 0023).

### Cuentas de huésped, etapa 1 del ADR 0024 (IMPLEMENTADO y desplegado el 2026-11-16)
- `guest_accounts` (una fila por huésped, `user_id` = usuario de Supabase Auth), global, sin membresías. `create_guest_account()` tras verificar el mail; rechazada para el dueño de plataforma y para quien tenga membresía.
- `guests.guest_account_id` (nullable) vincula la fila por organización con la cuenta.
- Reservar exige cuenta verificada: solo `account_create_booking` (authenticated). `site_create_booking` fue revocada a `public`, `anon` y `authenticated`.
- `my_guest_bookings`, `my_guest_booking(id)`: reservas propias entre organizaciones.
- Panel `cuenta.<dominio>`: mis reservas (lista y detalle), ayuda, cerrar sesión. Verificación de mail por código (Supabase `signUp`, `verifyOtp`, `resend`, `resetPasswordForEmail`).
- Cookie `sb-guest-auth` con `Domain=.<rootDomain>`, propia y separada de la cookie del panel (que es host-only a propósito).
- Ayuda contextual: WhatsApp de soporte de Lagunear (`brand.support.whatsapp`, env `NEXT_PUBLIC_SUPPORT_WHATSAPP`) para consultas generales; WhatsApp del alojamiento con el código de reserva para problemas de una reserva (hasta 20 reservas listadas).
- La migración `20261116000001_guest_accounts.sql` fue aplicada a la base real con `apply_migration` (nombre `guest_accounts`).
- **No está en la etapa 1:** cambiar mail, borrar cuenta, "Mis datos", búsqueda por código de reserva en paneles de dueño y plataforma, retirar la consulta por código + 4 dígitos.

### Portada de la raíz (IMPLEMENTADO y desplegado hasta el commit `d95a262`)
`src/app/page.tsx`: logo, título, dos tarjetas ("Soy huésped" → `cuenta.`, "Soy anfitrión" → `app.`) y bloque de WhatsApp. El host `admin.` se escribe a mano y **no se enlaza desde ningún lado**. Los paneles no se loguean desde la raíz porque las sesiones son separadas a propósito.

## 5. Estado del repositorio (importante)

Repo GitHub `valentinodionisi13-svg/alojar`, clon de trabajo en `/home/claude/alojar`. Rama `main`; **cada push a main despliega solo en Vercel**.

Commits recientes ya empujados: `abbaceb` y `8f9900a` (cuentas de huésped), `cb7d125` (ayuda y número de soporte), `d95a262` (portada de la raíz). Anteriores: `706f43b` (símbolo de marca).

**Cambios hechos el 2026-11-16/17 y NO commiteados ni subidos (solo en la copia de trabajo):**
- `messages/es.json`: espacio `landing` ampliado (título "Reservas directas para tu alojamiento", `features`, `steps`, `guests`, `faq`, textos de unirse).
- `src/app/page.tsx`: portada ampliada (seis funciones, tres pasos, sección de viajeros, FAQ con `<details>`, bloque final de WhatsApp). Pasó typecheck, ESLint y las pruebas; se vio bien en pantalla grande y celular.
- `docs/email-templates/01…05-*.html`: cinco plantillas de mail rediseñadas (verde pino `#1d5c45`, franja naranja `#e0562a`, código grande con `{{ .Token }}`), para pegar en Supabase (Confirm sign up, Reset password, Change email address, Reauthentication, Magic link).
- `public/email/logo.png`: logo blanco con ola naranja que usan las plantillas vía `https://lagunear.com.ar/email/logo.png`. **Hasta desplegarlo, los mails se ven sin logo.**
- `docs/decisions/0025-host-requests.md`: ADR en estado "proposed".

Notas: el dueño ya pegó una versión anterior de las plantillas en Supabase (dijo "listo las dos"; no vi capturas) y configuró SMTP con Resend (dominio verificado, API key nueva creada con permiso de envío para `lagunear.com.ar`). Las plantillas nuevas **no están pegadas todavía**. El dueño aún no decidió si pide mejorar más su estética: me preguntó si se pueden mejorar, y le ofrecí variantes (degradé, tarjeta con más aire, pie con WhatsApp, olas en la cabecera). **Sin respuesta.**

## 6. Base de datos (de `docs/database/schema.md`)

Migraciones en `supabase/migrations/` (19 archivos al 2026-11-16: `20261111000001`…`000014`, `20261114000001`…`000004`, `20261116000001`). Proyecto Supabase vivo: `alojar-dev` (id `eghvgpkjcjdfhjpoiftl`). Proyecto Vercel `alojar`. **Hoy ese proyecto es el real y el de desarrollo a la vez; no hay un staging separado confirmado (DESCONOCIDO)** aunque CLAUDE.md exige verificar en staging.

Convenciones: PK `uuid`, `created_at`/`updated_at`; claves foráneas compuestas `(organization_id, id)` entre tablas de negocio; dinero `*_minor bigint` + `currency char(3)`; estados como `text` con `CHECK`; funciones auxiliares en el esquema `private` (no expuesto por la API), `SECURITY DEFINER`, `search_path = ''`; `anon` sin privilegios de tabla; `authenticated` con permisos por columna (columnas protegidas inalcanzables aunque la política de fila permita escribir).

Tablas por dominio:
- Plataforma: `plans`, `plan_features`, `platform_owner`, `platform_organization_notes`.
- Organizaciones y facturación SaaS: `organizations`, `subscriptions`, `subscription_payments`.
- Acceso: `profiles` (copia del mail escrita solo por trigger en `auth.users`), `permissions`, `roles`, `role_permissions`, `memberships`, `membership_permissions`, `invitations`.
- Propiedades: `properties`, `property_access`.
- Alojamientos: `unit_types`, `units` (slots para tipos por cupo), `rates`, `unit_occupancy`.
- Reservas: `guests`, `bookings`, `booking_nights`.
- Pagos: `payments`, `payment_accounts` (tokens cifrados, sin grant de select en columnas de token), `payment_links`, `webhook_events`.
- Sitios: `property_sites`, `payment_settings`.
- Cuentas de huésped: `guest_accounts`.
- Auditoría: `audit_log` (append-only).

Helpers en `private`: `current_org_id()`, `has_permission(key)` (orden: rol dueño, deny explícito, grant explícito, rol), `can_access_property`/`property_in_scope`, `org_is_writable()` (suspendida = solo lectura), `role_assignable`/`membership_manageable` (anti-escalamiento), `is_platform_owner()` (único dueño Y sesión aal2), `recent_mfa(interval)`, `plan_limit(org, key)`, `require_fresh_mfa` (30 min), `require_strict_mfa` (1 min).

RPC públicas (cada una re-verifica autorización): `platform_create_organization`, `platform_set_organization_status`, `platform_invite_organization_owner`, `platform_organization_usage`, `create_invitation`, `accept_invitation`, `my_permissions`, `create_availability_block`, `create_pooled_block`, `release_availability_block`, `set_pooled_quota`, `quote_stay`, `create_booking`, `set_booking_status`, `cancel_booking`, `record_payment`, `reverse_payment`; sitios: `site_content`, `site_quote`, `save_payment_settings`, `confirm_transfer_payment`; checkout (solo service role): `checkout_prepare`, `checkout_attach`, `checkout_discard`, `checkout_release`, `checkout_rotate_tokens`, `record_provider_payment`; cron: `expire_held_bookings` (solo service role); cuentas: `create_guest_account`, `account_create_booking`, `my_guest_bookings`, `my_guest_booking`.

Límites de las reservas anónimas antiguas: 2 retenciones abiertas por teléfono, 200 por organización.

Triggers de integridad: límites de plan (`max_properties`, `max_users`), protección del último dueño, separación dueño/membresía, roles de sistema inmutables, fila única e inmutable de `platform_owner`, auditoría append-only, auditoría de cambios de fila con datos personales redactados.

## 7. Autenticación, permisos y aislamiento

- **Panel de anfitrión:** un usuario de panel pertenece a exactamente una organización (ADR 0003). Permisos por rol con overrides por membresía. Sesión host-only en `app.`.
- **Dueño de plataforma:** una fila en `platform_owner`; chequeo en proxy, servidor y base; MFA aal2 obligatorio; operaciones sensibles exigen código reciente (30 min; reversas, 1 min). Sin impersonación ni segundo admin. `admin.` sin enlaces públicos.
- **Huésped:** usuario de Supabase Auth + fila en `guest_accounts`; sesión propia (`sb-guest-auth`, dominio de raíz, para que un solo ingreso sirva en `cuenta.` y en todos los sitios `<nombre>.<dominio>`).
- **Aislamiento:** RLS + claves foráneas compuestas; pruebas SQL de fuga por cada tabla de tenant (`supabase/tests/`). Detalle de controles y su prueba en `docs/security/checklist.md`.
- **Cabeceras de seguridad** en toda respuesta (HSTS, nosniff, sin framing, referrer, permissions, COOP) vía `next.config.ts`; verificadas con `curl -I` en build de producción.
- **Turnstile** en reserva y consulta (falla cerrado cuando está activo): `src/lib/turnstile.ts`, ADR 0023. **El widget no está creado en Cloudflare ni las variables `NEXT_PUBLIC_TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY` cargadas en Vercel (PENDIENTE; estado exacto DESCONOCIDO).**

## 8. Integraciones externas

| Servicio | Uso | Estado |
| --- | --- | --- |
| Supabase | DB, Auth, Storage | En uso. SMTP propio configurado. Protección contra contraseñas filtradas **desactivada** (requiere plan Pro) |
| Vercel | Hosting, despliegue automático, cron diario | En uso |
| Resend | Mails de reservas y SMTP de Supabase Auth | Dominio verificado; key nueva creada por el dueño. Entrega real y carpeta (bandeja/spam) **sin probar** |
| Mercado Pago | Cobro por organización | Solo respuestas simuladas |
| Cloudflare | DNS y Turnstile | Turnstile **sin activar** (ver arriba) |

## 9. Pruebas y resultados conocidos

- Vitest: 193 pruebas pasando en el último chequeo (2026-11-16 y de nuevo el 2026-11-17 tras tocar la portada). `npx tsc --noEmit`, `npx eslint .` y `npm run build` pasaron.
- SQL: `scripts/test-db.sh` contra Postgres 16 local (`pg_ctlcluster 16 main start`) pasó antes de aplicar la migración de cuentas de huésped. Archivos citados en el checklist: `phase1_core.sql`, `phase5_public_sites.sql`, `phase5_checkout.sql`, `phase6_platform_dashboard.sql`, `phase7_guest_accounts.sql`.
- E2E: historias escritas para fases 2 y 3 (`e2e/organization.z-accommodations.spec.ts`, `e2e/organization.z-bookings.spec.ts`) que según el roadmap corren en CI.
- Asesor de Supabase en la base real: solo avisos intencionales y la protección contra contraseñas filtradas desactivada.
- `npm audit` limpio el 2026-11-14 (según el checklist; no re-ejecutado).
- **Sin probar de punta a punta:** registro real con código por mail, "olvidé mi contraseña", una reserva de prueba desde un sitio, Mercado Pago real, mails de reserva. El dueño pudo crear una cuenta el 2026-11-16/17 ("Ya pude crear la cuenta"), así que el registro funciona en producción, pero no sé en qué carpeta llegó el mail.
- **Cantidad de pruebas ≠ cobertura:** nadie midió cobertura ni calidad de las pruebas.

## 10. Problemas, riesgos y limitaciones conocidos

Marcados como RIESGO conocido, no como hallazgo de auditoría verificado.
- No hay entorno de staging separado confirmado; migraciones y despliegues van a la base y al dominio reales.
- Mercado Pago sin prueba real; firma y respuesta OAuth sin verificar.
- Sin backups ni restauración probada (requiere Supabase Pro). Sin monitoreo de disponibilidad ni alertas. Sin límite por IP en el borde. Sin Content-Security-Policy (previsto primero en modo reporte).
- Entrega de mails no es confiable ante fallos: no hay outbox con reintentos (**no verificado**; el roadmap solo dice "sin clave = sin mail").
- Dueño de plataforma sin procedimiento de emergencia (perdió MFA / cuenta comprometida).
- Seguridad de las cuentas del propio Valen (GitHub, Vercel, Supabase, registrador): **pendiente** activar verificación en dos pasos.
- Texto legal: política de privacidad y términos sin revisión de abogado; debe mencionar Cloudflare y los terceros nuevos. Facturación electrónica, ARCA, Ingresos Brutos, Ley 25.326: nada resuelto.
- La portada promete cobro por Mercado Pago (aún sin probar en real).
- **El ADR 0010 ("Guests book without an account") figura "accepted" y lo reemplaza de hecho el ADR 0024; no sé si tiene marca de "superseded". Revisarlo y actualizarlo.** Lo mismo para el título del ADR 0014 ("Azul tinta") frente al diseño real "Pino y naranja".
- La expiración de reservas es diaria por cron (más liberación perezosa); no hay proceso de reconciliación documentado.

## 11. ADR

Aceptados (0001–0024): 0001 monolito modular · 0002 multitenancy por filas con RLS y claves compuestas · 0003 un usuario de panel pertenece a una sola organización · 0004 ocupación unificada con restricción de exclusión · 0005 inventario híbrido · 0006 dinero en enteros · 0007 pagos de huéspedes vs facturación SaaS · 0008 plantillas cerradas y enrutamiento por host · 0009 un solo dueño de plataforma · 0010 huéspedes sin cuenta (reemplazado de hecho por 0024) · 0011 planes como datos · 0012 marca central e i18n · 0013 áreas bajo prefijos reales y acceso por host · 0014 sistema de diseño (enmendado a "Pino y naranja") · 0015 tarifas y bloqueos · 0016 reservas · 0017 pagos · 0018 Mercado Pago · 0019 sitios públicos · 0020 checkout público con service role en un archivo · 0021 medios en bucket público único · 0022 tablero de plataforma, cobros manuales, notas privadas · 0023 Turnstile · 0024 cuentas de huésped y reseñas.

**0024, decisiones tomadas por el dueño (CONFIRMADO):** una cuenta global por huésped; verificación por código; reseñas solo de quien se alojó y la reserva fue pagada y terminó, hasta 30 días después del check-out; filtro automático de insultos, links, teléfonos y mails con lista en español rioplatense que ignora acentos, mayúsculas y símbolos parecidos, sin bloquear críticas educadas; reseñas inmutables; una respuesta inmutable del dueño por reseña; solo el dueño de plataforma puede retirar una reseña, con motivo registrado; promedio visible desde 3 reseñas, antes "Alojamiento nuevo"; sin reseñas importadas; **calificación privada de huéspedes por dueños (etapa 3): solo la ve el dueño que la escribe y el dueño de plataforma.** Etapas 2 (reseñas) y 3 (calificación privada) **no empezadas y requieren su aprobación explícita.**

**0025 "Quiero ser anfitrión": PROPUESTO, nada construido.** Diseño propuesto: una persona = un usuario de Supabase Auth con dos sesiones separadas; el huésped pide con un formulario corto (nombre del alojamiento, ciudad, tipo, cantidad de unidades, WhatsApp, más un cuadro opcional "Contanos algo más"); fila en `host_requests`, una abierta por cuenta; solo el dueño de plataforma (MFA) aprueba o rechaza; al aprobar se crea la organización y el usuario pasa a dueño con membresía; mail de aviso; reescribir la regla 14 como "una *sesión* de huésped nunca da acceso a `app` ni `admin`". El dueño respondió en la conversación: (1) pregunté qué opinaba de los campos y respondió "¿qué creés vos?" → mi recomendación fue dejar esos campos y pedir CUIT y dirección después de aprobar; **no confirmó**; (2) volver a pedir tras un rechazo: **después de 7 días (CONFIRMADO)**; (3) el plan inicial: no entendió la pregunta; le expliqué que hay tres planes (`starter`, `professional`, `business`) y propuse `starter`; **sin respuesta**. Hay que cerrar los puntos 1 y 3 con él antes de construir.

## 12. Pendientes y prioridades

Pedido por el dueño y todavía abierto:
1. **Commitear y subir** portada ampliada, plantillas de mail, logo y ADR 0025 (esperando su "ok"; le pregunté y no respondió todavía).
2. Que el dueño pegue las plantillas nuevas en Supabase (Authentication → Emails → Templates) con asuntos sugeridos: "Tu código de Lagunear", "Recuperá tu contraseña", "Confirmá tu mail nuevo", "Código de seguridad", "Tu código para entrar".
3. Mejorar aún más la estética de los mails (opciones ofrecidas, sin respuesta).
4. Construir "Quiero ser anfitrión" tras cerrar el ADR 0025.
5. Web de presentación completa: el dueño dijo "No sé qué es lo que necesitas" y dejó el contenido a mi criterio; la portada ampliada es la base y los textos son un primer borrador mío que debe revisar. No inventar precios ni comisiones.
6. Pruebas manuales del dueño: registro con código (carpeta de entrada), recuperar contraseña, reserva de prueba que aparezca en "Mis reservas". Confirmar que el WhatsApp de soporte es `1178186735` (asumí el número `5491178186735`, lo dio como "el número nuevo").

Pendientes técnicos y de negocio ya listados antes: Turnstile real, límite por IP en Vercel, 2FA en las cuentas del dueño, Supabase Pro (backups, contraseñas filtradas), asesoría legal, alertas en el panel, editor de planes, sincronización iCal, Mercado Pago y Resend con pruebas reales, facturación, limpieza de fotos huérfanas, cambiar mail, borrar cuenta, búsqueda por código en paneles, retirar el acceso por código + 4 dígitos.

**Misión de auditoría integral (pedida el 2026-11-17, NO empezada):** el dueño adjuntó un documento de misión de 24 secciones (se llama "MISIÓN: AUDITORÍA INTEGRAL, HARDENING, CORRECCIÓN Y PREPARACIÓN PARA PRODUCCIÓN DE LAGUNEAR"). Pide actuar como CTO / arquitecto / especialista en seguridad SaaS / QA / operaciones. Etapa 0: inspeccionar todo el repositorio, **sin modificar código**, y entregar `AUDITORIA_INTEGRAL_LAGUNEAR.md` con arquitectura, inventario de módulos, estado de cada función, dependencias, problemas (P0 a P3, con evidencia, severidad, solución, complejidad, dependencias y prueba necesaria), pruebas faltantes, configuraciones no verificables y recomendaciones priorizadas. Luego fases: plan de corrección (esperar su aprobación), corrección por módulo, validación, preparación de producción. Entregables finales: 15 documentos (matriz de riesgos, plan de corrección, matriz de pruebas, inventario de seguridad, checklist de producción, plan de backup y recuperación, plan de monitoreo, matriz de cumplimiento Argentina, informe de pruebas, recomendación final sobre piloto, etc.). Condición para recomendar un piloto con dinero real: cero P0 abiertos, controles fundamentales comprobados y flujos de reservas y pagos probados en real y controlado. Reglas del dueño para esa misión: explicar en español claro, recomendar en vez de pedir decisiones técnicas, no inventar hallazgos ni marcar como aprobado lo que no se ejecutó, no pedir credenciales por el chat, no usar datos reales de huéspedes, no cambiar reglas de negocio ni arquitectura sin consultar, y detenerse ante una vulnerabilidad crítica. **El documento original de la misión se subió al chat como archivo (`ded71e8a-attachment.txt`); pedíselo al dueño o buscalo si seguís necesitándolo, porque este resumen no lo reproduce completo.**

Orden de prioridad que recomiendo (es mi propuesta, no una decisión del dueño): primero lo que el dueño necesita para el miércoles (mails y portada subidos, pruebas manuales), luego la auditoría Etapa 0, luego cerrar y construir el ADR 0025, luego la presentación completa. Cualquier cambio sensible espera su aprobación.

## 13. Detalles de la conversación que no están en el código

- Los mails del flujo de registro usan **código**, no enlace, por eso las plantillas muestran `{{ .Token }}` (Supabase exige SMTP propio antes de permitir editar plantillas).
- El dueño quería entrar desde `lagunear.com.ar` eligiendo "Soy huésped" o "Soy anfitrión", y escribir `admin.` a mano. Por eso la raíz no aloja un login: los paneles tienen sesiones separadas a propósito.
- El clasificador automático rechazó una vez un push; no se esquivó, se explicó al dueño y se esperó su "subila".
- Se aplicó la migración de cuentas a la base real solo después de su "ok" explícito.
- El dueño pidió una opinión sobre "quiero ser anfitrión" estilo Airbnb: cambiar el rol sobre el mismo mail, aprobándolo él a mano; mi consejo fue un flujo de solicitud con aprobación, con accesos separados.
- La base de datos de otros proyectos suyos (Picadito, DioniSee, bar, portfolio) existe pero **no es parte de Lagunear**; no mezclar.
- Preferencias de comunicación: sin tono de IA, directo y plano; formal cuando corresponda.

## 14. Instrucciones para la nueva instancia

1. **Leé este documento completo antes de tocar nada.**
2. Leé `CLAUDE.md`, `AGENTS.md`, `docs/roadmap/phases.md`, `docs/architecture/overview.md`, `docs/database/schema.md`, `docs/security/checklist.md`, los ADR 0013, 0018 a 0025 y el `docs/modules/<módulo>.md` del módulo que vayas a tocar. Para código Next.js, usá `node_modules/next/dist/docs/` como referencia, no tu memoria.
3. Inspeccioná el repositorio y **contrastá cada afirmación de este documento con el código real**: `git log --oneline`, `git status` (hay cambios sin commitear listados en la sección 5), `supabase/migrations/`, `supabase/tests/`, `src/proxy.ts`, `src/lib/hosts.ts`, `src/config/brand.ts`. Si algo difiere, anotalo y avisá al dueño; no asumas que el documento tiene razón.
4. Corré `npx tsc --noEmit`, `npx eslint .`, `npm test` y `scripts/test-db.sh` para conocer la línea de base antes de cambiar nada. No marques una prueba como aprobada si no la corriste.
5. No hagas commit, push, migraciones a la base real ni cambios de configuración externa sin el "ok" explícito del dueño. No imprimas ni pidas secretos en el chat: se configuran como variables de entorno o en el panel correspondiente.
6. Respetá las reglas de la sección 3. Si creés que alguna debe cambiar, proponelo con ADR y esperá aprobación.
7. Hablá con el dueño en español claro, sin jerga, con pasos concretos; el código, los commits y la documentación técnica van en inglés.
8. Empezá por preguntar al dueño qué quiere hacer primero entre las prioridades de la sección 12, y por la auditoría (Etapa 0) si pide continuarla. La Etapa 0 no modifica código.
9. Al terminar cada trabajo: qué cambió, dónde, qué se verificó y qué falta, en pocas líneas.
