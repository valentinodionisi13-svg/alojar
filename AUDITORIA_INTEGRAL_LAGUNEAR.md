# Auditoría integral de Lagunear — Etapa 0 (diagnóstico técnico y documental)

Fecha: 2026-11-17 · Rama de trabajo: `claude/lagunear-project-audit-41vuae` · Estado del repo: sin commits nuevos, sin cambios en código funcional, migraciones ni configuraciones.

**Cómo leer este documento.** Cada afirmación lleva una etiqueta:

| Etiqueta | Significa |
| --- | --- |
| VERIFICADO | Lo comprobé yo en esta sesión (código, base real en solo lectura, pruebas ejecutadas, API de GitHub/Vercel). |
| EXPERIMENTO | Lo reproduje en una base local descartable. No toca producción ni el repo. |
| NO VERIFICADO | No pude comprobarlo con las herramientas que tengo. Está listado en la sección 6. |

Lo que hice y lo que no:

- Instalé dependencias con `npm ci` (carpeta `node_modules`, ignorada por git).
- Corrí Vitest, ESLint, typecheck y las pruebas SQL contra un PostgreSQL 16 local.
- Consulté GitHub, Vercel y Supabase **solo en lectura**. En Supabase solo corrí consultas al catálogo y conteos agregados, sin leer datos personales.
- No corrí `npm run build`, ni las pruebas e2e (necesitan Docker y un Supabase local). Quedan como no ejecutadas.
- No se expone ningún secreto en este documento.

---

# PARTE 1 — Informe de auditoría integral

## 1.1 Resumen ejecutivo

**Lagunear está bien construido para su etapa, y hoy no hay nada que pierda dinero ni datos reales, porque la base casi no tiene datos de negocio.** Con esa misma honestidad: **todavía no está listo para un piloto con dinero real**.

- **P0 (crítico, explotable hoy): 0 confirmados.** No encontré ninguna vulnerabilidad que hoy permita robar datos o dinero. En la base real hay 1 organización, 1 propiedad, 0 reservas, 0 pagos y 0 cuentas de Mercado Pago conectadas.
- **P1 (bloquea un piloto con dinero real): 6.** Las más importantes:
  - No existe separación de entornos. Un solo proyecto Supabase hace de desarrollo y producción, y cada push a `main` se despliega a producción aunque el CI falle. Esto ya pasó el 2026-11-14.
  - Los permisos de varias tablas de la base real **no coinciden con lo que dice la documentación**. Las pruebas del repo no lo detectan porque corren sobre un entorno simulado.
  - El anti-bots Turnstile está **apagado en producción** y, aun encendido, no protege las funciones públicas de la base.
  - Mercado Pago nunca se probó en real y en producción ni siquiera está configurado.
  - No hay backups, monitoreo ni procedimiento de emergencia.
  - Falta cerrar el aspecto legal y fiscal.
- **Lo que está bien** (comprobado):
  - Aislamiento por organización (RLS) sin fugas en las 713 comprobaciones SQL.
  - Autorización consistente en las 41 funciones SECURITY DEFINER que pueden llamar usuarios.
  - Webhook de Mercado Pago con firma, idempotencia e índices únicos que impiden duplicar pagos.
  - Dinero en enteros, logs sin datos personales y secretos en variables sensibles de Vercel.
  - Redirecciones sanitizadas y OAuth con `state`.
  - 0 vulnerabilidades en dependencias de producción.

## 1.2 Resultados de las pruebas ejecutadas

| Prueba | Resultado | Etiqueta |
| --- | --- | --- |
| Vitest (`npm test`) | 27 archivos, **193 de 193 pasan** (coincide con el handoff) | VERIFICADO |
| ESLint (`npx eslint .`) | 0 errores | VERIFICADO |
| Typecheck (`npm run typecheck`) | Pasa. Corrido solo con `tsc` falla, porque faltan los tipos que genera `next typegen` | VERIFICADO |
| Pruebas SQL (`scripts/test-db.sh`, PostgreSQL 16) | 10 archivos, **713 comprobaciones, 0 fallos** | VERIFICADO |
| Pruebas SQL con los permisos por defecto de Supabase | **28 fallos** (ver hallazgo R-02) | EXPERIMENTO |
| `npm audit` producción | 0 vulnerabilidades | VERIFICADO |
| `npm audit` completo | 7 moderadas, solo en herramientas de desarrollo (cadena de typescript-eslint). El checklist decía "limpio" el 2026-11-14 | VERIFICADO |
| `npm run build`, pruebas e2e (Playwright) | No ejecutadas | NO VERIFICADO |
| Último CI en GitHub (`main`, commit `e98191e`) | Pasó (corrida 59) | VERIFICADO |

Detalle del conteo SQL: phase1 180 · phase2 65 · phase3 87 · phase4_mercadopago 67 · phase4_payments 41 · phase5_checkout 49 · phase5_media 16 · phase5_public_sites 99 · phase6 64 · phase7 45.

## 1.3 Qué pasó con los cambios en `main` (historial investigado)

| Hecho | Evidencia | Etiqueta |
| --- | --- | --- |
| Todos los commits recientes los escribió "Claude" (sesión anterior), pero **la cuenta `valentinodionisi13-svg` es quien los empujó**: figura como actor en las 59 corridas del CI y como creador de cada despliegue en Vercel | API de GitHub y de Vercel | VERIFICADO |
| `21df0cb` (portada ampliada, plantillas de mail, ADR 0025): empujado a las 03:59:47 UTC del 2026-11-17 y desplegado a producción en el acto | Corrida 58 y despliegue en Vercel (estado READY) | VERIFICADO |
| `e98191e` ("Add files via upload", subió el handoff por la web de GitHub): 04:05 UTC, desplegado a producción | Corrida 59 y despliegue en Vercel | VERIFICADO |
| El handoff dice que `21df0cb` estaba "sin commitear ni subir". **Ya estaba subido 5 minutos antes de que el propio handoff se subiera** | Marcas de tiempo | VERIFICADO |
| No hay Pull Requests. La única rama en GitHub es `main`, sin protección | API de GitHub | VERIFICADO |
| El deploy a producción **no espera al CI**: el commit `fa69d99` falló el CI (corrida 50) y su despliegue a producción quedó READY igual, dos minutos después del push | Corrida 50 y despliegue en Vercel | VERIFICADO |
| Despliegues a producción en los últimos días: 15 listados, todos con destino `production`, todos desde `main` | Vercel | VERIFICADO |

**Conclusión sobre la autorización.** Los pushes salieron de tu cuenta de GitHub, con tus credenciales o autorización. Eso es lo que muestra Git. **No puedo saber desde Git si dijiste "ok" en el chat para cada push**, porque ese consentimiento no queda en el repositorio. Los cambios eran portada, textos, plantillas de mail y un ADR en estado "propuesto", sin migraciones ni lógica de pagos. No encontré daño en los cambios en sí. **Lo importante es el proceso**: nada impide que un push accidental llegue a producción (ver R-01). No revertí ni toqué nada.

## 1.4 Separación entre desarrollo, staging y producción (prioridad C)

**Hechos verificados:**

- Hay **un solo proyecto Supabase para Lagunear**, llamado `alojar-dev`. Es la base de la web pública `lagunear.com.ar`. En Supabase no hay branches.
- Hay **un solo proyecto Vercel** (`alojar`). No hay entornos personalizados (staging). `lagunear.com.ar` y `*.lagunear.com.ar` apuntan a producción.
- Las variables `NEXT_PUBLIC_SUPABASE_URL` y `..._PUBLISHABLE_KEY` están cargadas para **Production y Preview**. Un despliegue de vista previa hablaría con la base de producción.
- `NEXT_PUBLIC_ROOT_DOMAIN` solo existe en Production. En Preview, la marca cae a los valores por defecto del código ("Alojar", `alojar.localhost`).
- Las claves secretas (`SUPABASE_SECRET_KEY`, `PAYMENT_TOKEN_KEY`, `RESEND_API_KEY`, `CRON_SECRET`) son de tipo *sensible* y existen **solo en Production**. Eso protege: una vista previa no puede usar el service-role.
- Las migraciones se aplican directo a la base real con `apply_migration`. Las versiones registradas en Supabase **no coinciden** con los nombres de archivo del repo: `20261111175103…` contra `20261111000001…`. Además, el repo tiene 1 migración de precios (`plan_prices`) donde la base tiene 2.
- Los datos de otros proyectos tuyos (`picadito`, portfolio) están en proyectos Supabase y Vercel **separados**. Eso está bien.
- El CI sí es un entorno de pruebas real y bueno para la base: reconstruye Postgres y un Supabase local en cada corrida y ejecuta las pruebas SQL y e2e. **No cubre integraciones** (Mercado Pago, mails, dominio, cookies entre subdominios).

**Consecuencias de compartir un solo proyecto (hoy, con base casi vacía):**

1. Una migración con error se aplica directo a los datos reales. Con clientes reales sería irreversible sin backup.
2. Toda prueba manual (cuentas, reservas de prueba) se mezcla con datos de clientes. La regla 23 de CLAUDE.md ("verificar en staging") **no se puede cumplir hoy**.
3. Un despliegue de vista previa podría escribir en la base de producción.
4. No hay forma de ensayar la restauración de un backup sin tocar producción.
5. No se puede probar Mercado Pago en modo prueba y en modo real al mismo tiempo.

## 1.5 Despliegue automático y controles previos a producción (prioridad F)

| Control | Estado | Etiqueta |
| --- | --- | --- |
| Deploy automático desde `main` a producción | Sí, en el acto del push | VERIFICADO |
| CI bloquea el deploy si falla | **No** (comprobado con la corrida 50) | VERIFICADO |
| Protección de rama `main`, PR obligatorio, revisión | **No** (`protected: false`, 0 PR) | VERIFICADO |
| CI en cada push y PR (lint, typecheck, unit, SQL, build, e2e) | Sí, y completo | VERIFICADO |
| Vista previa de PR/rama protegida con login de Vercel | Sí (SSO "todo excepto dominios propios") | VERIFICADO |
| Reglas de firewall / rate limit en Vercel | **No pude leerlas** (la API me negó el acceso; hay que reautorizar o mirar el panel) | NO VERIFICADO |
| Versión de Node: Vercel reporta `26.x`, CI usa `22`, mi equipo `22.23` | Desalineadas | VERIFICADO |
| CLI de Supabase en CI: `version: latest` | Sin fijar | VERIFICADO |
| Plan de Vercel (el cron diario es típico del plan gratuito, que **no permite uso comercial**) | Desconocido | NO VERIFICADO |
| Rollback | Hay despliegues anteriores marcados como candidatos a rollback | VERIFICADO |
| Errores de runtime en los últimos 7 días | Ninguno | VERIFICADO |

## 1.6 Hallazgos (detalle)

### R-01 · P1 · Sin entornos separados y despliegue sin freno
Ver 1.4 y 1.5. **Solución:** proteger `main`, exigir CI verde antes de producción y crear un Supabase de staging. Ver Fase A y B del plan.

### R-02 · P1 · Los permisos reales de la base no son los documentados
**Qué encontré:** consulté el catálogo de la base real (solo lectura). Nueve tablas tienen **todos los permisos de tabla** para los roles `anon` (visitante sin sesión) y `authenticated`: `booking_nights`, `bookings`, `guests`, `payments`, `platform_organization_notes`, `rates`, `unit_occupancy`, `unit_types`, `units`. Son las tablas creadas **después de la migración 3**.

**Causa:** Supabase otorga esos permisos por defecto a toda tabla nueva en `public`. La migración 3 hizo `revoke` una sola vez para las tablas que existían entonces. Las migraciones siguientes agregan `grant select` y dan por hecho que no hay nada más.

**Por qué las pruebas no lo ven:** `supabase/tests/00_local_supabase_stub.sql` simula Supabase **sin esos permisos por defecto**. Corrí las pruebas SQL del repo en una base local con los permisos por defecto reproducidos. Resultado: **28 comprobaciones fallan** (phase1: 9, phase2: 6, phase3: 8, phase4_payments: 3, phase5: 1, phase6: 1).

**Qué NO encontré:** ninguna fuga de datos. En todos los casos fallidos, la fila sigue protegida por RLS (consultas devuelven 0 filas, escrituras rechazadas por políticas o triggers). Los fallos dicen "esperaba *permission denied*, obtuve 0 filas / error de RLS / error de trigger". Es decir: **la barrera de RLS funciona, pero se perdió la segunda barrera** (permisos por columna) que la documentación afirma tener.

**Riesgo concreto:** `guests.guest_account_id` no tiene ningún trigger de protección. Con el permiso de tabla completo, un miembro con permiso `guests.manage` podría actualizar esa columna en los huéspedes de su propia organización y vincularlos a otra cuenta de huésped. Necesitaría el identificador interno de esa cuenta, que no es adivinable. Lo deduje por lectura de políticas y permisos; **no lo ejecuté contra la base real**.

**Solución propuesta:** una migración que revoque los permisos por defecto en esas tablas, deje los `grant` mínimos y ajuste `alter default privileges`. En la prueba, reproducir los permisos por defecto de Supabase y agregar una verificación por catálogo ("anon no tiene permisos de tabla"). Requiere tu aprobación porque es una migración.

### R-03 · P1 · Turnstile apagado y con diseño que "falla abierto" (prioridad A)
**Veredicto, con evidencia:**

1. **En producción está apagado ahora.** Vercel no tiene `TURNSTILE_SECRET_KEY` ni `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. Con la clave secreta vacía, `verifyTurnstile` devuelve `true` (el código dice "Off until TURNSTILE_SECRET_KEY exists" y hay una prueba que lo confirma). Reserva, consulta y registro de huésped no tienen anti-bots.
2. **El diseño falla abierto cuando falta la clave.** El checklist dice "falla cerrado cuando está encendido", y eso es cierto, pero **si la variable desaparece por un error de configuración, la protección se apaga sin avisar**. No hay alerta ni señal visible.
3. **Hay un acoplamiento frágil entre las dos claves.** El widget solo se dibuja si existe la clave pública. Si algún día se carga solo la clave secreta, **todos los huéspedes quedan bloqueados** (el token nunca llega).
4. **Aunque se encienda, protege poco.** La verificación vive solo en las server actions. Las funciones públicas de la base (`site_booking_lookup`, `site_quote`, `site_content`) y los endpoints de registro de Supabase Auth se pueden llamar **directamente** con la clave pública de Supabase, que cualquiera ve en el navegador, saltándose el formulario y el captcha.

**¿Es una falla de seguridad real?** Es una **debilidad real de severidad P1 para un piloto**, no una vulnerabilidad explotable con consecuencias hoy. Aclaro lo que NO es: no es una puerta abierta a datos ajenos. El impacto es abuso automatizado: reservas basura y carga. Cerrarlo exige tres cosas: encender Turnstile en la app, activar CAPTCHA en Supabase Auth, y poner límites en la base. Ver Fase A y E.

### R-04 · P1 · Mercado Pago: sin configurar en producción y sin prueba real (prioridad E)
**Verificado:**

- En Vercel producción **no existen** `MERCADOPAGO_APP_ID`, `MERCADOPAGO_CLIENT_SECRET` ni `MERCADOPAGO_WEBHOOK_SECRET`. En la base hay **0 cuentas de pago conectadas y 0 eventos de webhook**. Mercado Pago está efectivamente apagado en producción. Falla de forma segura: sin secreto, todo webhook recibe 401.
- **Firma:** `signature.ts` verifica HMAC-SHA256 con comparación en tiempo constante. **El formato del texto firmado es una suposición** (el propio código dice "UNVERIFIED against Mercado Pago's documentation"). Hay que contrastarlo con la documentación vigente y con el sandbox. Si el formato está mal, **todos los webhooks reales serían rechazados**.
- **Idempotencia:** hay tabla `webhook_events` con único `(provider, event_id)` y, además, índice único en `payments.provider_payment_id`. El mismo evento o el mismo pago **no se puede registrar dos veces** (VERIFICADO en los índices reales).
- **Re-consulta al proveedor:** el pago se vuelve a pedir a Mercado Pago con el token del vendedor antes de actuar. Se compara el monto con el del enlace y se valida que la cuenta del vendedor pertenezca a esa organización.

**Debilidades encontradas (todas P2/P3, no rompen el dinero hoy):**

- **R-04a · P2 · Pago que llega tarde.** Si el pago se aprueba después de que la reserva se liberó por vencimiento, `record_provider_payment` registra el cobro pero **la reserva sigue cancelada**. No hay alerta ni reconciliación: el dinero quedaría cobrado sin estadía. Hace falta una alerta y un reporte de "pagos sin reserva activa".
- **R-04b · P3 · Reclamo de evento no atómico.** `begin_webhook_event` devuelve `true` a dos entregas simultáneas del mismo evento. La carrera la absorbe el índice único (una de las dos falla con 500 y Mercado Pago reintenta, y el reintento ve el pago ya registrado). Es correcto en el resultado pero ruidoso. Conviene un claim con bloqueo.
- **R-04c · P3 · Sin ventana de frescura** del `ts` de la firma. La idempotencia vuelve inofensiva la repetición, pero es buena práctica acotarla.
- **R-04d · P3 · Moneda no se compara** al registrar un pago del proveedor (solo monto). Hoy todo es ARS.
- **R-04e · P3 · Sin job de reconciliación** contra Mercado Pago (el único respaldo es el webhook).

### R-05 · P1 · Operación: backups, monitoreo y emergencia
Ya figuraba como riesgo conocido. **Nuevos datos:** no pude confirmar el plan de Supabase ni de Vercel. Sin backups con restauración probada, un error o un borrado no es recuperable. Sin monitoreo ni alerta, una caída de un día pasaría inadvertida. Sin procedimiento para el dueño de plataforma, perder el MFA bloquea todo el panel `admin.`.

### R-06 · P1 · Funciones públicas sin límites de frecuencia (prioridad B)
Ver sección 1.7.

### R-07 · P2 · Reservas en espera se pueden usar para bloquear inventario
Los límites existentes son 2 retenciones abiertas por teléfono y 200 por organización. El teléfono lo escribe cada cuenta de huésped, así que **muchas cuentas descartables con mail verificado pueden llenar las 200 retenciones y bloquear la oferta durante las horas de espera**. No hay límite por cuenta ni por IP. Se libera solo al vencer (cron diario y liberación al consultar).

### R-08 · P2 · Autenticación (Supabase Auth)
- Protección contra contraseñas filtradas: **desactivada** (verificado; requiere Pro).
- Registro abierto (`enable_signup`). CAPTCHA de Auth, límites de envío de mails, plantillas pegadas y política de contraseñas: **NO VERIFICADOS**, la API que tengo no los expone.
- Entrega real de mails (carpeta, SPF/DKIM/DMARC de `lagunear.com.ar`): NO VERIFICADO.

### R-09 · P2 · Cookie de huésped compartida entre todos los sitios
La cookie `sb-guest-auth` se emite para `.lagunear.com.ar`: la ven todos los subdominios de clientes (`*.lagunear.com.ar`). Es `HttpOnly`, `Secure` y `SameSite=Lax`, y la regla 19 prohíbe código de clientes. **Pero no hay Content-Security-Policy**: un fallo de XSS en cualquier sitio expondría la sesión de huésped. Solución: CSP en modo solo reporte primero, y decidir con ADR si el aislamiento por subdominio basta.

### R-10 · P2 · Historial de migraciones desalineado
Versiones distintas entre repo y base (1.4), y 1 archivo de repo contra 2 migraciones aplicadas para los precios de planes. Si alguien usa `supabase db push` o `db reset`, el resultado puede repetir o saltear cambios. **No puedo confirmar que no se editó una migración ya aplicada** (regla 20) porque no hay hash en la base. Hace falta reconciliar con una línea base documentada.

### R-11 · P2 · Cobertura de pruebas real
- Las pruebas SQL son fuertes (713) pero **corren sobre un entorno que no es Supabase** (R-02).
- e2e solo cubre fases 1 a 3. **No hay e2e** del flujo público de reserva, cuentas de huésped, ni pagos de Mercado Pago.
- Nadie midió cobertura de código.
- Pruebas no ejecutadas por mí: build y e2e.

### R-12 · P2 · Legal, fiscal y datos personales
Política de privacidad y términos sin revisión de abogado. Ley 25.326, facturación electrónica y obligaciones fiscales: nada resuelto (informado por el handoff, no verificable en el código). La landing promete cobro por Mercado Pago (aún no operativo). Para un piloto con dinero real es bloqueante.

### R-13 · P3 · Documentación desactualizada (el código manda)

| Documento | Problema |
| --- | --- |
| `LAGUNEAR HANDOFF.md` | Nombre con espacio. Sección 5 desactualizada: dice "sin commitear" y ya estaba subido |
| `CLAUDE.md` y handoff | Mandan leer `docs/modules/<módulo>.md`: **no existe** esa carpeta |
| `docs/architecture/overview.md` | Menciona `src/integrations/*`: no existe (Mercado Pago vive en `src/modules/payments/mercadopago`) |
| ADR 0010 | Sigue "accepted" aunque el 0024 lo reemplaza de hecho |
| ADR 0014 | Título "Azul tinta", diseño real "Pino y naranja" |
| ADR 0024 | Dice "built locally", ya está desplegado |
| `docs/roadmap/phases.md` | Fase 2 dice "fotos: no iniciado" y la Fase 5 las marca construidas. Fase 1 llama "proposed" al ADR 0022, que está aceptado. Cuentas de huésped figura "built locally" |
| `docs/security/checklist.md` | Las últimas 4 filas quedaron pegadas debajo de la sección "Pending before real customers". Dice que `npm audit` está limpio y hoy hay 7 moderadas en desarrollo. Afirma que anon no tiene acceso a las tablas, falso en la base real (R-02) |
| `src/config/brand.ts` | Por defecto la marca es "Alojar" y el dominio `alojar.localhost`. Funciona hoy porque Production define las variables. `lagunear.com.ar` está escrito a mano en `messages/es.json` y en las 5 plantillas de mail (regla 16) |

### R-14 · P3 · Otros
- `get_payment_account_secrets` devuelve los tokens **cifrados** a cualquier miembro con `payments.record`, no solo con `payment_accounts.manage`. Sin la clave `PAYMENT_TOKEN_KEY` no sirven, pero conviene el mínimo privilegio.
- `connection.ts` está marcado `"use server"` y exporta `completeMercadoPagoConnection`: queda invocable como acción. Exige sesión, permiso y `state`, así que no es un riesgo hoy.
- La consulta por código responde igual ante cualquier error (bien), pero el tiempo de respuesta podría diferir entre "código inexistente" y "código existente con otro teléfono". Con ruido de red es inexplotable en la práctica.
- Asesor de rendimiento de Supabase: 19 índices sin uso (esperable con base vacía).

## 1.7 Enumeración de códigos de reserva (prioridad B)

**¿Se pueden adivinar códigos?** En la práctica, **no**:

- El código tiene 6 caracteres de un alfabeto de 32 símbolos (sin ambiguos), generado con `gen_random_uuid()` sin sesgo (verificado en `private.new_booking_code`). Son **unos 1.070 millones** de posibilidades por organización.
- Para consultar hay que acertar además los **últimos 4 dígitos del teléfono** (10.000 posibilidades), y la consulta está acotada al sitio publicado y a su propiedad. Ver reserva ajena exige acertar ~10¹³ combinaciones por sitio.
- Cualquier error devuelve el mismo mensaje (`booking_not_found`), sin pista de si el código existe.
- La respuesta no contiene datos personales del huésped.

**Protecciones que existen:** validación de formato, error uniforme, acotación por sitio y propiedad, Turnstile en la app (apagado hoy y saltable llamando a la función directamente).

**Protecciones que faltan:**

- No hay contador de intentos fallidos ni bloqueo.
- No hay límite por IP en el borde (no pude confirmarlo en Vercel).
- Supabase no aplica límites por IP a las llamadas a funciones.

**¿Hace falta rate limiting?** Sí, pero **no por el riesgo de adivinar**, sino por abuso y costo: cada consulta con formato válido ejecuta `release_expired_holds` (una operación de escritura sobre la organización). Un atacante puede generar carga y escrituras repetidas sin autenticarse, directo contra la API de Supabase.

**Recomendación:** (1) regla de límite por IP en Vercel para `/consultar`, `/reservar` y login; (2) contador de intentos por sitio en la base; (3) retirar la consulta por código + 4 dígitos cuando la cuenta de huésped esté completa (ya está previsto en el ADR 0024); (4) que la consulta no ejecute escrituras.

## 1.8 RLS, funciones SQL y aislamiento entre organizaciones (prioridad D)

**Verificado en la base real (catálogo, solo lectura):**

- **RLS activo en las 31 tablas de `public`.** Una sola sin políticas: `webhook_events`, intencional (solo service-role).
- **Todas las funciones SECURITY DEFINER** (public y private) tienen `search_path` vacío: protege contra secuestro de esquema.
- **Funciones ejecutables por `authenticated`:** 41 en `public`. Revisé cada una buscando verificación de autorización en el cuerpo:
  - Las de panel validan `has_permission` y la organización de la sesión (`current_org_id`), y varias también `org_is_writable`.
  - Las de plataforma validan `require_platform_owner`. Las que mueven dinero o notas exigen además MFA reciente (30 min) o estricto (1 min).
  - Las de huésped validan `auth.uid()`.
  - Ninguna función invocable carece de control. Las funciones públicas para visitantes son solo tres, y son las previstas: `site_booking_lookup`, `site_content`, `site_quote`.
- **Funciones solo para service-role** (sin acceso de `anon` ni `authenticated`): `checkout_*`, `record_provider_payment`, `record_provider_refund`, `begin/finish_webhook_event`, `cancel_provider_link`, `expire_held_bookings` y **`site_create_booking`** (revocada, como decía el handoff). Verificado.
- **Esquema `private`:** `anon` no tiene USO. `authenticated` sí lo tiene, pero el esquema no se expone por la API REST. No pude confirmar la lista de esquemas expuestos del proyecto.
- **Storage:** bucket `site-media` público, limitado a 5 MB y a JPEG/PNG/WebP. Las políticas de escritura exigen pertenecer a la organización dueña de la carpeta, permiso `site.manage` y organización escribible.
- **Un solo dueño de plataforma** (1 fila) y **no es a la vez miembro** (0 coincidencias). Verificado.
- **Invariantes de pagos:** índices únicos por `provider_payment_id` y por reversa (`payments_one_reversal_idx`). Pagos inmutables y correcciones con asiento inverso.
- **Ocupación:** el índice GiST `no_overlap` existe en `unit_occupancy`. Sin política de escritura para clientes (la escritura queda a las funciones), pero ver R-02: los permisos de tabla están abiertos.

**Lo que NO pude verificar:** una comparación línea a línea de las definiciones en vivo contra las migraciones (lo cubren las pruebas SQL en limpio, no las definiciones reales), políticas de las 31 tablas una por una (revisé las que tienen permisos desviados), y pruebas de fuga contra la base real (no corresponde ejecutarlas en producción).

## 1.9 Mercado Pago y consistencia de pagos
Ver R-04. Resumen: el flujo está bien diseñado (firma, idempotencia, re-consulta, validación de cuenta y monto, índices únicos). Hoy es inalcanzable en producción por falta de configuración, y **dos riesgos cuentan antes del piloto**: el formato de la firma sin comprobar y el pago que llega tarde sin alerta.

---

# PARTE 2 — Matriz de riesgos priorizada

Severidad: **P0** crítico explotable hoy · **P1** bloquea piloto con dinero real · **P2** corregir antes de escalar · **P3** mejora.
Complejidad: B baja (horas) · M media (1 a 3 días) · A alta (más de 3 días).

| ID | Sev. | Riesgo | Evidencia | Solución | Compl. | Depende de | Prueba necesaria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | P1 | Sin entornos separados; deploy a producción sin esperar el CI; `main` sin protección | Un Supabase, un Vercel, corrida 50 fallida desplegada | Proteger `main`, exigir CI, Supabase y Vercel de staging, ADR de entornos | M | Tu aprobación (ADR) | Un push con CI roto no llega a producción |
| R-02 | P1 | Permisos de tabla abiertos para `anon` y `authenticated` en 9 tablas; sin segunda barrera | Catálogo real; 28 fallos en el experimento | Migración que revoca y re-otorga lo mínimo; prueba con permisos por defecto de Supabase | M | Aprobación de migración; R-01 (probar primero en staging) | Pruebas SQL con permisos por defecto de Supabase en CI |
| R-03 | P1 | Turnstile apagado, falla abierto, saltable por RPC y por Auth | Env de Vercel; código; flujo | Encender Turnstile + CAPTCHA de Supabase Auth + alerta si falta la clave + límites en la base | B/M | Cuenta de Cloudflare | Prueba de bloqueo sin token; alerta de configuración |
| R-04 | P1 | Mercado Pago sin configurar ni probar en real; firma sin verificar | Env de Vercel; 0 cuentas; comentario del código | Contrastar firma con docs y sandbox; configurar variables; prueba punta a punta | A | Credenciales de MP (por vos, no por chat); dominio https | E2E en sandbox de MP; prueba de firma real |
| R-05 | P1 | Sin backups probados, monitoreo ni emergencia del dueño | Handoff; checklist; sin evidencia en contrario | Plan Pro, backup + restauración probada, monitoreo, procedimiento de recuperación | M | Decisión de gasto | Restauración ensayada y cronometrada |
| R-06 | P1 | Funciones públicas sin límites; escrituras desde consultas anónimas | Código y permisos | Límite por IP en Vercel, contador de intentos, retirar escritura de la consulta | M | R-03 | Prueba de límite |
| R-07 | P2 | Reservas en espera abusables para bloquear inventario | Límites actuales 2 y 200 | Límite por cuenta/IP; confirmar con captcha de Auth | M | R-03 | Prueba de abuso |
| R-04a | P2 | Pago tardío sobre reserva liberada sin alerta | `record_provider_payment` | Alerta y reporte de pagos sin reserva activa; política de devolución | M | R-04 | Prueba de pago tardío en sandbox |
| R-08 | P2 | Auth: contraseñas filtradas, CAPTCHA, mails, política | Asesor; sin acceso a configuración | Pro, CAPTCHA, SPF/DKIM/DMARC, probar entrega | B/M | R-05 | Registro y recuperación de contraseña probados |
| R-09 | P2 | Cookie de huésped común a todos los subdominios, sin CSP | `cookies.ts`; `next.config.ts` | CSP en modo solo reporte y luego bloqueo; ADR de aislamiento | M | ADR | Prueba de CSP sin romper fotos ni checkout |
| R-10 | P2 | Historial de migraciones desalineado | list_migrations vs archivos | Línea base documentada; reconciliar | B | R-01 | Reconstruir entorno desde cero y comparar |
| R-11 | P2 | Pruebas sin cobertura de flujo público, huésped y pagos | `e2e/` | e2e de reserva pública, cuentas y MP sandbox; medir cobertura | A | R-01 | Nuevos e2e en CI |
| R-12 | P2 | Legal, fiscal y datos personales sin resolver | Handoff | Revisión legal; matriz de cumplimiento; textos definitivos | A | Tu gestión con asesor | Revisión documentada |
| R-04b/c/d/e | P3 | Claim no atómico, sin ventana de `ts`, moneda sin comparar, sin reconciliación | Código y funciones | Claim con bloqueo; ventana; comparar moneda; job de reconciliación | M | R-04 | Pruebas de concurrencia |
| R-13 | P3 | Documentación desactualizada | Sección 1.6 | Actualizar docs, ADR y `docs/modules/` | B | Aprobación de cada ADR | Revisión de consistencia |
| R-14 | P3 | Mínimo privilegio en secretos de pago; `"use server"`; timing; CI sin fijar | Sección 1.6 | Ajustes menores y fijar versiones | B | — | Pruebas unitarias |

---

# PARTE 3 — Plan de corrección por fases

**Reglas del plan:** cada fase empieza con tu aprobación; ningún cambio de arquitectura sin ADR; ninguna migración a la base real sin tu "ok" explícito; ningún push a `main` sin tu "ok"; todo se prueba primero en staging (a partir de la Fase B).

**Fase A — Frenar el riesgo de proceso y apagar lo evidente (1 a 2 días, casi todo es configuración en paneles que haces vos con mis pasos).**

1. Proteger `main` en GitHub: PR obligatorio y CI verde para fusionar.
2. Que Vercel solo despliegue a producción desde una rama protegida con el CI en verde.
3. Activar verificación en dos pasos en GitHub, Vercel, Supabase y el registrador del dominio.
4. Confirmar planes de Vercel y Supabase y activar backups (Pro).
5. Crear el widget de Cloudflare Turnstile y cargar las dos claves en Vercel. Activar CAPTCHA en Supabase Auth.
6. Reglas de límite por IP en Vercel para `/consultar`, `/reservar` y login.
   *(R-01, R-03, R-05, R-06 parcial)*

**Fase B — Entornos (ADR + 2 a 4 días).** Crear Supabase de staging, entorno Preview de Vercel con sus propias variables, dominio de staging, procedimiento de migración por CLI, reconciliación del historial de migraciones. *(R-01, R-10)*

**Fase C — Base de datos (migración, 2 a 3 días).** Revocar permisos por defecto, dejar los mínimos, corregir `alter default privileges`, protección de `guests.guest_account_id`, ajustar las pruebas para reproducir los permisos por defecto de Supabase y agregar verificación por catálogo. Se prueba primero en staging. *(R-02, R-14)*

**Fase D — Pagos (3 a 5 días + pruebas externas).** Contrastar la firma con la documentación vigente, configurar Mercado Pago en sandbox, claim atómico de eventos, ventana de `ts`, comparación de moneda, alerta de pagos tardíos, job de reconciliación, e2e en sandbox. Después prueba real controlada con monto mínimo. *(R-04 y derivados)*

**Fase E — Abuso y límites en la base (2 a 3 días).** Contador de intentos por sitio, límite de retenciones por cuenta, consulta sin escrituras, retirar la consulta por código al completar el ADR 0024. *(R-06, R-07)*

**Fase F — Operación (2 a 4 días).** Monitoreo con alerta al teléfono, restauración de backup ensayada, procedimiento de emergencia del dueño de plataforma, CSP en modo reporte, alertas en el panel, alinear Node, fijar CLI, medir cobertura. *(R-05, R-09, R-11, R-14)*

**Fase G — Documentación, legal y piloto.** Actualizar docs y ADR, matriz de cumplimiento Argentina, textos legales, y **piloto controlado con dinero real solo si hay cero P0 y P1 abiertos**. *(R-12, R-13)*

---

# PARTE 4 — Matriz de pruebas

Estados: ✅ ejecutada y pasa · ⚠️ existe pero con límite · ❌ falta · ⏸ no ejecutada por mí.

| Área | Prueba | Estado | Evidencia / qué falta |
| --- | --- | --- | --- |
| Unitarias | Vitest 193 | ✅ | 27 archivos pasan |
| Estática | ESLint, typecheck | ✅ | Sin errores |
| Aislamiento | 713 comprobaciones SQL (RLS, permisos, límites, auditoría) | ⚠️ | Pasan en Postgres plano. Con permisos por defecto de Supabase fallan 28 (R-02) |
| Permisos de tabla | Verificación por catálogo de que `anon` no tiene permisos | ❌ | Agregar (Fase C) |
| Pruebas contra Supabase real o staging | Misma batería en staging | ❌ | No existe staging |
| Dependencias | `npm audit` | ✅ | 0 en producción, 7 moderadas en desarrollo |
| Build | `npm run build` | ⏸ | Corre en CI (pasó); no lo ejecuté aquí |
| E2E | Fases 1 a 3 | ⏸ | Escritas, corren en CI, no las ejecuté |
| E2E | Reserva pública, cuenta de huésped, consulta | ❌ | Falta |
| Pagos | Firma, idempotencia, re-consulta (con respuestas simuladas) | ⚠️ | Hay pruebas, pero contra simulaciones |
| Pagos | Mercado Pago real o sandbox punta a punta | ❌ | Falta (R-04) |
| Pagos | Pago tardío, concurrencia de webhooks, reconciliación | ❌ | Falta |
| Anti-bots | Bloqueo sin token, prueba de configuración incompleta | ⚠️ | Hay pruebas unitarias del módulo; falta la prueba de integración y de alerta |
| Abuso | Límite por IP, intentos de consulta, retenciones masivas | ❌ | Falta |
| Seguridad | Cabeceras de seguridad | ⚠️ | Presentes en `next.config.ts`; verificadas por el handoff con `curl`, no re-ejecutado |
| Seguridad | CSP | ❌ | No existe |
| Mails | Entrega a bandeja y spam, plantillas pegadas | ❌ | Falta |
| Operación | Restauración de backup | ❌ | Sin backups confirmados |
| Operación | Monitoreo y alertas | ❌ | Inexistente |
| Despliegue | Un push con CI roto no llega a producción | ❌ | Hoy ocurre al revés |
| Rendimiento | Carga sobre disponibilidad y consulta | ❌ | No hay |
| Cobertura | Medición de cobertura de código | ❌ | No medida |

---

# PARTE 5 — Checklist de preparación para producción

Marca: ✅ cumplido y verificado · ⚠️ parcial · ❌ falta · ❓ no pude verificarlo.

**Código y calidad**
- ✅ Lint, typecheck, pruebas unitarias y SQL pasan
- ⚠️ Pruebas SQL contra permisos reales de Supabase (28 fallos)
- ❌ E2E del flujo público y de pagos
- ❌ Cobertura medida

**Base de datos**
- ✅ RLS en todas las tablas
- ✅ Funciones SECURITY DEFINER con `search_path` vacío y control de autorización
- ❌ Permisos de tabla mínimos (R-02)
- ⚠️ Historial de migraciones reconciliado (R-10)
- ❌ Migraciones probadas en staging antes de producción

**Entornos y despliegue**
- ❌ Staging separado (Supabase y Vercel)
- ❌ `main` protegida
- ❌ Producción espera CI verde
- ✅ Secretos como variables sensibles solo en Production
- ✅ Rollback disponible (despliegues anteriores)

**Seguridad de aplicación**
- ✅ Proxy por host, MFA aal2 del dueño, cookies separadas
- ✅ Redirecciones sanitizadas, OAuth con `state`
- ❌ Turnstile activo (R-03)
- ❌ CAPTCHA de Supabase Auth
- ❌ Límites por IP en el borde
- ❌ CSP
- ❓ Reglas de firewall de Vercel (sin acceso)

**Pagos**
- ✅ Firma, idempotencia, re-consulta, índices únicos
- ❌ Firma contrastada con la documentación de Mercado Pago
- ❌ Variables de Mercado Pago cargadas
- ❌ Prueba real controlada
- ❌ Alerta de pagos tardíos y reconciliación

**Operación**
- ❌ Backups con restauración probada
- ❌ Monitoreo y alertas al teléfono
- ❌ Procedimiento de emergencia del dueño de plataforma
- ❌ Verificación en dos pasos en GitHub, Vercel, Supabase y registrador
- ❓ Plan de Vercel (el uso comercial exige plan de pago)

**Correo**
- ❓ SPF, DKIM y DMARC de `lagunear.com.ar`
- ❌ Entrega real probada
- ⚠️ Plantillas en el repo, pegadas en Supabase sin confirmar

**Legal y negocio**
- ❌ Política de privacidad y términos revisados por abogado
- ❌ Facturación electrónica, obligaciones fiscales, Ley 25.326
- ❌ Precios y comisión definidos

**Piloto con dinero real:** recomendable **solo** cuando no haya P0 ni P1 abiertos y los flujos de reserva y pago estén probados en real, de forma controlada.

---

# PARTE 6 — Información que todavía necesito de vos

1. **Documento de misión (24 secciones):** quedó registrado como **información pendiente**. No lo tengo ni lo reconstruí. Sin él, no puedo confirmar que los seis entregables cubren todo lo que pediste.
2. **Autorización de los pushes a `main`:** Git muestra que salieron de tu cuenta. ¿Recordás haberlos pedido o aprobado en el chat, o querés que se trate como incidente de proceso?
3. **Plan de Vercel** (gratuito o de pago) y **plan de Supabase** (Free o Pro): la API que tengo no los muestra. Afecta backups, uso comercial y contraseñas filtradas.
4. **Configuración de Supabase Auth** (no la puedo leer): ¿CAPTCHA activo?, límites de mails, política de contraseñas, URLs de redirección permitidas, plantillas pegadas (¿las nuevas o las anteriores?), esquemas expuestos en la API.
5. **Reglas de firewall de Vercel:** la API me negó el acceso. ¿Hay alguna regla de límite o bloqueo cargada? Si no sabés, te guío en el panel.
6. **Cloudflare y mail:** ¿existe algún widget de Turnstile? ¿Los registros SPF, DKIM y DMARC de `lagunear.com.ar` están completos en Resend? ¿Desde qué carpeta llegó el mail de tu cuenta de prueba?
7. **Mercado Pago:** ¿tenés ya una aplicación creada en el panel de desarrolladores? Las credenciales las cargamos por el panel de Vercel, nunca por el chat.
8. **Datos que hay en la base real:** hoy son datos de prueba (1 organización, 1 cuenta de huésped). ¿Confirmás que son todos descartables y que podemos limpiar la base antes del piloto?
9. **Staging:** ¿aprobás crear un segundo proyecto Supabase y un entorno de pruebas en Vercel? Es una decisión de arquitectura con costo posible y pide un ADR.
10. **Asesor legal y contable:** ¿tenés a alguien definido para privacidad, términos, facturación y Ley 25.326?
11. **Precios y comisión:** el handoff dice que están sin definir. ¿Hay novedades?
12. **Seguridad de tus cuentas:** ¿están activas las verificaciones en dos pasos de GitHub, Vercel, Supabase, Cloudflare, Resend y el registrador?

*Fin de la Etapa 0. No implementé correcciones. Espero tu aprobación para pasar a la Fase A del plan o al orden que prefieras.*
