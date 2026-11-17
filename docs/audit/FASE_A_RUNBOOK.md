# Fase A — Runbook operativo (para quien no es desarrollador)

**Estado: BORRADOR. Nada de esto se ejecutó.** Fecha: 2026-11-17 · Rama: `claude/lagunear-project-audit-41vuae`.
Este documento prepara la Fase A de `AUDITORIA_INTEGRAL_LAGUNEAR.md`. Cada tarea se hace **solo después de tu "ok" explícito**, una por una.

## 0. Cómo usar este documento

**Leyenda.**

| Marca | Significa |
| --- | --- |
| 🔎 verificar | El nombre de la opción en el panel puede haber cambiado. Lo que escribo viene de la documentación oficial consultada hoy, no de haber visto la pantalla. **Si lo que ves no coincide, parás y me avisás con una captura.** No adivines. |
| ✅ comprobado | Lo verifiqué yo en esta auditoría (con la API de GitHub, Vercel o Supabase, o leyendo el repo). |
| 💲 | Puede tener costo. Los precios están en `ADR_STAGING.md` y hay que confirmarlos en la página oficial antes de pagar. |

**Reglas de trabajo.**

1. **Una tarea por vez.** Al terminar, guardás la evidencia (captura de pantalla) y me avisás. Recién ahí seguimos.
2. **Nunca me pegues claves, tokens, códigos de recuperación ni contraseñas en el chat.** Si una tarea genera una clave, va directo a tu gestor de contraseñas y al panel que corresponda.
3. **Antes de tocar algo, anotá cómo estaba** (captura). Eso es lo que usás para volver atrás.
4. **Durante la Fase A no se empuja nada directo a `main`.** Todo cambio de código pasa por rama + Pull Request, una vez que A4 esté hecha.
5. Si algo sale raro, **no improvises**: parás, sacás captura y me escribís. Todas las tareas tienen marcha atrás, pero la marcha atrás también la hacemos juntos.

**Quién hace qué.** Casi todo son clics en paneles a los que solo vos tenés acceso. Yo preparo los pasos, reviso las capturas que me mandes y verifico desde afuera con las herramientas de lectura que ya tengo. Yo no entro a tus cuentas ni cambio configuraciones sin tu aprobación.

## 1. Mapa de tareas

| ID | Tarea | Dónde | Costo | Depende de | Riesgo si sale mal | Tiempo (vos) |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | Revisar los planes actuales | 5 paneles (solo lectura) | no | nada | ninguno | 30 min |
| A2 | Verificar la verificación en dos pasos (2FA) | cuentas | no | nada | quedarte afuera de una cuenta | 1 a 2 h |
| A3 | Que producción no reciba despliegues sin tu control | GitHub + Vercel | no | A1 | bajo | 30 min |
| A4 | Proteger la rama `main` | GitHub | 💲 si el plan lo exige | A1 | bajo | 20 min |
| A5 | Pull Requests y verificaciones obligatorias | GitHub | no | A4 | bajo | 30 min + espera del CI |
| A6 | Preparar Cloudflare Turnstile (y luego activarlo) | Cloudflare + Vercel | no | A2, A3 | medio al activarlo | 30 min + 30 min |
| A7 | Revisar CAPTCHA y límites de Supabase Auth | Supabase (solo lectura) | no | A1, A2 | ninguno | 30 min |
| A8 | Diseñar límites de frecuencia en Vercel | Vercel + DNS | 💲 posible | A1, A3 | medio al activarlo | 30 min |
| A9 | Backups y procedimiento de emergencia | Supabase + documento | 💲 | A1, A2 | bajo | 1 h |

Orden recomendado: **A1 → A2 → A3 → A4 → A5 → A9 → A7 → A6 → A8.** El porqué está en `IMPLEMENTATION_ROADMAP.md`.

---

## A1 · Revisar los planes actuales (solo lectura)

**Para qué.** Tres decisiones dependen de saber qué plan tenés en cada servicio: si GitHub puede bloquear `main` en un repositorio privado, si Vercel permite uso comercial, y si Supabase hace backups.

| Dato que buscás | Dónde | Qué anotar |
| --- | --- | --- |
| Plan de GitHub de tu cuenta | GitHub → tu foto → Settings → Billing and plans 🔎 | "Free", "Pro" u otro |
| Plan de Vercel del equipo | Vercel → Settings del equipo → Billing 🔎 | "Hobby", "Pro" u otro |
| Plan de Supabase de la organización | Supabase → Organization → Billing 🔎 | "Free", "Pro" u otro, y si tiene "Spend cap" |
| Plan de Cloudflare del dominio | Cloudflare → el dominio → Overview 🔎 | "Free" u otro |
| Plan de Resend | Resend → Settings → Billing / Usage 🔎 | "Free", "Pro", y límite diario |

**Qué configurar.** Nada. Solo anotar y sacar captura.

**Cómo comprobar que lo hiciste bien.** Me mandás las cinco capturas (podés tapar datos de pago) y yo las cruzo con lo que ya vi: el cron diario y el límite de reglas del firewall hacen sospechar que Vercel está en Hobby, pero no lo pude confirmar con la herramienta de solo lectura.

**Cómo revertir.** No aplica.

**Cómo leer el resultado.**

| Si ves… | Significa | Decisión |
| --- | --- | --- |
| Vercel **Hobby** | Vercel limita Hobby a **uso personal y no comercial** (fuente: reglas de uso justo de Vercel). Lagunear es un negocio | Pasar a Pro **antes de tener clientes reales** (D2 en el roadmap) |
| Supabase **Free** | Sin backups diarios propios y los proyectos pueden pausarse por inactividad | Pasar a Pro antes del piloto (D3) |
| GitHub **Free** con repo privado | **No se pueden hacer cumplir** reglas de rama en repos privados | Decidir D1: pasar a Pro/Team o aceptar que A4 sea solo "de palabra" |

---

## A2 · Verificar la verificación en dos pasos (2FA)

**Para qué.** Hoy una sola contraseña robada en cualquiera de estas cuentas permitiría desplegar código, leer la base o redirigir el dominio. Es el riesgo más barato de cerrar.

**Cuentas a revisar** (en este orden, de más a menos crítica):

1. El **correo** que usás para recuperar contraseñas de todo lo demás (Gmail u otro). Si ese cae, caen todas.
2. **GitHub** (código; un push a `main` despliega).
3. **Vercel** (despliegues y variables secretas).
4. **Supabase** (la base de datos).
5. **Registrador del dominio** `lagunear.com.ar` (si alguien lo toma, controla todo). Para dominios `.ar` el acceso suele ser por NIC Argentina con tu Clave Fiscal 🔎: confirmá cómo se protege.
6. **Cloudflare** (DNS y Turnstile).
7. **Resend** (mails).
8. **Mercado Pago** (tu cuenta y el panel de desarrolladores).

**Qué hacer en cada cuenta** (los nombres exactos varían 🔎; buscá "Security", "Password and authentication" o "Two-factor"):

| Paso | Detalle |
| --- | --- |
| 1 | Entrá a la sección de seguridad de la cuenta |
| 2 | Si dice "2FA desactivado": activalo con una **app autenticadora** (la que uses en el celular). Evitá SMS cuando haya alternativa |
| 3 | El panel te muestra **códigos de recuperación**. Guardalos **en dos lugares fuera del celular** (gestor de contraseñas + papel guardado). **No los pegues en el chat** |
| 4 | Cerrá sesión, abrí una ventana privada, volvé a entrar y comprobá que pide el segundo paso |
| 5 | En la misma sección, mirá "sesiones activas" y "tokens / aplicaciones autorizadas": cerrá lo que no reconozcas |

**Qué configurar / valor.** 2FA = activado en las 8 cuentas. Dos lugares de recuperación por cuenta.

**Cómo comprobar.** Tabla con 8 filas, cada una con "2FA activo: sí/no" y fecha. Me la pasás escrita (sin códigos). Para GitHub y Vercel además mirás tokens y aplicaciones conectadas: **ya hay conexiones activas de herramientas de IA** a GitHub, Vercel y Supabase. Revisalas y decidí cuáles querés mantener.

**Cómo revertir.** **No se desactiva 2FA.** Si perdés el acceso, usás los códigos de recuperación. Por eso el paso 3 es obligatorio.

**Riesgo.** Quedarte afuera si perdés el celular y los códigos. Con dos copias de recuperación es bajo.

---

## A3 · Que producción no reciba despliegues sin tu control

**Qué pasa hoy (✅ comprobado).** Cada push a `main` se despliega a producción de inmediato, sin esperar al CI. Ya pasó con un CI fallido (commit `fa69d99`, corrida 50).

**Solución A3a (sin código, la que recomiendo ahora): una rama `production` separada.** `main` sigue recibiendo cambios, pero **Vercel solo publica en `lagunear.com.ar` lo que vos pasás a la rama `production`**, después de ver el CI en verde.

| Paso | Dónde | Qué hacer |
| --- | --- | --- |
| 1 | GitHub → repositorio → pestaña Code → menú de ramas | Escribí `production` y elegí "Create branch: production from main" 🔎. Queda en el mismo commit que `main` hoy |
| 2 | Vercel → proyecto `alojar` → Settings → Environments → **Production** → **Branch Tracking** 🔎 | Cambiá la rama de `main` a `production`. Guardá |
| 3 | Vercel → Deployments | No debería aparecer ningún despliegue nuevo de producción por este cambio. Si aparece, es solo la reconstrucción del mismo código |

**Cómo se promueve a producción de ahora en adelante** (rutina de 4 pasos):

1. El cambio llega a `main` (por Pull Request, ver A4 y A5).
2. Mirás en GitHub → Actions que el CI de ese commit esté **verde** (los dos trabajos: `checks` y `e2e`).
3. Pasás `main` a `production` (en GitHub: "Compare" `production...main` → "Create pull request" → "Merge"; sin editar nada).
4. Vercel despliega a producción. Mirás Deployments hasta "Ready" y abrís el sitio.

**Cómo comprobar que funcionó.**

- Hacés un cambio mínimo en `main` (por ejemplo, una línea en un documento, vía Pull Request) y comprobás que Vercel crea un despliegue **"Preview"** y **no** toca producción.
- Después hacés la rutina de promoción y comprobás que aparece el despliegue de producción con ese commit.
- Yo lo verifico desde afuera con la lista de despliegues (campo `target`).

**Cómo revertir.** Vercel → Settings → Environments → Production → Branch Tracking → volvés a `main`. Si un despliegue de producción salió mal: Vercel → Deployments → un despliegue anterior marcado como candidato → "Instant Rollback" 🔎 (✅ hay dos candidatos hoy).

**Límites que tenés que saber.**

- Es un **control manual**: depende de que mires el CI. No es automático.
- Con GitHub Free y repo privado, **nada impide técnicamente** que alguien con acceso empuje directo a `production`. Por eso A4 depende del plan.
- Mientras no exista el staging (Fase B), los despliegues "Preview" de `main` **usan la base de producción** (variables de Preview compartidas, ✅ comprobado). Están protegidos con login de Vercel, pero **no se hacen pruebas con datos reales desde ahí**. Se corrige en la Fase B.
- El cron de expiración de reservas solo corre en producción.

**Solución A3b (automática, más adelante).** "Deployment Checks" de Vercel: producción se crea pero **no se asigna al dominio** hasta que el CI reporta verde. Requiere modificar `.github/workflows/ci.yml` (código de CI) y confirmar que el plan de Vercel lo permite 🔎. Queda para una fase con tu aprobación.

---

## A4 · Proteger la rama `main` en GitHub

**Depende de A1.** Según la documentación de GitHub, las reglas de rama **se aplican en repositorios privados solo con GitHub Pro, Team o Enterprise**; en Free solo valen en repos públicos. **No hagas público el repositorio para resolver esto.**

**Dónde.** GitHub → repositorio → Settings → "Rules" → "Rulesets" (o "Branches" → "Branch protection rules") 🔎.

**Qué configurar** (valores propuestos; el nombre exacto de cada casilla 🔎):

| Opción a buscar | Valor | Por qué |
| --- | --- | --- |
| Rama objetivo | `main` (y una segunda regla igual para `production`) | Las dos son las que llegan a clientes |
| Require a pull request before merging | **Activado** | Nadie empuja directo |
| Required approvals | **0** | Sos la única persona; con 1 te bloquearías. Subir a 1 si entra otra persona |
| Require status checks to pass | **Activado**, con los trabajos `checks` y `e2e` ✅ (nombres tomados de `ci.yml`) | El CI debe estar verde para fusionar |
| Require branches to be up to date | **Activado** | El CI corre sobre el resultado final |
| Block force pushes | **Activado** | Evita reescribir historia |
| Restrict deletions | **Activado** | Evita borrar la rama |
| Bypass list / "Do not allow bypassing" | **Nadie en la lista** | Si vos podés saltearla, no protege |

Las verificaciones obligatorias solo aparecen en la lista **después de que el CI corrió al menos una vez sobre un Pull Request** (ver A5). Si no las ves todavía, guardá la regla sin ellas y volvé a editarla después de A5.

**Cómo comprobar.**

1. En la web de GitHub intentás editar un archivo y guardar "directo en `main`": tiene que estar bloqueado u obligarte a abrir un Pull Request.
2. Yo verifico con la API que la rama figure como protegida (hoy figura `protected: false`).

**Cómo revertir.** La regla se puede poner en "Disabled" o borrar desde la misma pantalla en segundos; no afecta código ni datos. **Procedimiento de emergencia:** si hay que corregir algo urgente y la regla estorba, la desactivás, corregís y la reactivás el mismo día; anotás por qué.

**Si tu plan no lo permite (D1).** Opciones: (a) pasar GitHub a Pro (💲, precio a confirmar en la página de planes); (b) seguir con A3a como único freno y asumir el riesgo.

---

## A5 · Pull Requests y verificaciones obligatorias

**Estado verificado.** `.github/workflows/ci.yml` ya corre en `pull_request` y en `push` a `main` ✅, con dos trabajos: `checks` (lint, tipos, pruebas, pruebas SQL, build) y `e2e` (navegador contra una base local).

| Paso | Qué hacer | Qué esperar |
| --- | --- | --- |
| 1 | Pedirme una rama de prueba con un cambio **solo de documentación** | Yo la preparo cuando me lo pidas; **no abro el Pull Request sin tu orden** |
| 2 | En GitHub abrís el Pull Request de esa rama hacia `main` | Arrancan `checks` y `e2e` (unos 10 minutos) |
| 3 | Mirás el botón de fusionar mientras corre el CI | Debe estar **deshabilitado** hasta que los dos queden verdes |
| 4 | Volvés a A4 y agregás `checks` y `e2e` como "obligatorias" | Ahora aparecen en la lista |
| 5 | Con el CI verde, fusionás | Funciona |
| 6 | **Prueba de bloqueo** (opcional, la hacemos juntos): una rama descartable con una prueba que falla a propósito; **nunca se fusiona** | El botón queda bloqueado con "Required checks failing". Después se borra la rama |

**Acuerdo de trabajo desde acá.** Yo trabajo siempre en una rama. Los Pull Requests los abro solo cuando vos lo pedís. **La fusión la hacés vos con el botón de GitHub.** Cada Pull Request lleva esta lista (la propongo; no la creé en el repo):

> ¿Qué cambia y por qué? · ¿Toca la base (migración)? · ¿Toca pagos o seguridad? · ¿Qué pruebas se corrieron? · ¿Cómo se revierte?

**Aviso de GitHub/Vercel.** Si más adelante se usan a la vez reglas de GitHub y "Deployment Checks" de Vercel, los trabajos del CI **no pueden tener nombres repetidos** (GitHub los identifica por nombre y se generan carreras). Hoy son `checks` y `e2e`: no hay conflicto.

**Cómo revertir.** Quitás las verificaciones de la regla en A4. Cerrás el Pull Request de prueba y borrás su rama.

---

## A6 · Preparar y luego activar Cloudflare Turnstile

**Contexto (✅ comprobado).** En producción **no existen** `NEXT_PUBLIC_TURNSTILE_SITE_KEY` ni `TURNSTILE_SECRET_KEY`; con la secreta vacía el código deja pasar todo (ADR 0023). Turnstile protege los formularios de la app (reservar, consultar, registro de huésped). **No protege** las funciones públicas de la base ni el registro directo de Supabase (se trata en la Fase E).

### A6a · Preparar (no cambia nada en producción)

| Paso | Dónde | Qué hacer |
| --- | --- | --- |
| 1 | Cloudflare (con 2FA activo, A2) → sección **Turnstile** 🔎 | "Add widget" / "Agregar widget" |
| 2 | Nombre | `Lagunear producción` |
| 3 | Hostnames | `lagunear.com.ar` y los subdominios que usan los formularios: `cuenta.lagunear.com.ar` y los sitios `*.lagunear.com.ar`. 🔎 **Verificá en la documentación de Cloudflare si agregar el dominio principal cubre los subdominios o si hay que listarlos o usar comodín**; no lo doy por hecho |
| 4 | Widget mode | **Managed** (el modo del ADR 0023) 🔎 |
| 5 | Crear. Cloudflare muestra una **Site key** (pública) y una **Secret key** (privada) | Guardalas **solo en tu gestor de contraseñas**. La secreta no sale de ahí ni va al chat |
| 6 | Otro widget aparte para staging más adelante (Fase B) | No ahora |

**Comprobar.** Que el widget figure en el panel con los hostnames. **Revertir:** borrar el widget (no afecta a nada hasta que se cargue en Vercel).

### A6b · Activar en producción (requiere tu "ok" aparte)

**Las dos variables se cargan en la misma sesión**, porque si queda solo la secreta cargada, el widget no se dibuja y **todos los huéspedes quedarían bloqueados** (✅ verificado en `turnstile-widget.tsx` y `turnstile.ts`).

| Paso | Dónde | Qué hacer |
| --- | --- | --- |
| 1 | Vercel → proyecto → Settings → Environment Variables 🔎 | "Add" |
| 2 | Nombre exacto `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Valor: la Site key. Entorno: **solo Production** |
| 3 | Nombre exacto `TURNSTILE_SECRET_KEY` | Valor: la Secret key. Entorno: **solo Production**. Marcala como **Sensitive** 🔎 |
| 4 | Vercel → Deployments → el último de producción → "Redeploy" 🔎 | `NEXT_PUBLIC_*` se incorpora al construir: confirmá que el redeploy **reconstruye** (si la opción dice "usar caché de build", desmarcala) 🔎 |
| 5 | Esperar "Ready" | |

**Cómo comprobar (con vos en un navegador real).**

1. Entrás a `https://<tu-sitio-de-prueba>.lagunear.com.ar` → reservar: **se ve el widget**.
2. Completás una reserva de prueba y funciona.
3. En `https://cuenta.lagunear.com.ar` el registro de huésped también muestra el widget.
4. Lo probás desde el celular.
5. Con tu autorización, yo hago una llamada **sin token** al formulario para confirmar que lo rechaza antes de tocar la base (es una operación sobre producción, la hacemos solo si lo aprobás).

**Cómo revertir.** Vercel → Environment Variables → **borrás las dos variables** → "Redeploy". Vuelve al estado actual (apagado). Tarda unos minutos.

**Qué cuidar.** Si Cloudflare tiene una caída, las reservas públicas fallan hasta que vuelva (ADR 0023). La política de privacidad debe mencionar a Cloudflare.

---

## A7 · Revisar CAPTCHA y límites de Supabase Auth (solo lectura)

**Para qué.** No puedo leer esta configuración con mis herramientas. Necesito que la mires y me cuentes.

**Qué hacer.** Supabase → proyecto `alojar-dev` → menú **Authentication**. Para cada pantalla, copiás el valor en esta tabla. **No cambiás nada.**

| Dónde 🔎 | Qué buscar | Qué anotar |
| --- | --- | --- |
| Authentication → Sign In / Providers → Email | Permitir nuevos registros; confirmar mail obligatorio; largo mínimo de contraseña; requisitos | Valores actuales |
| Authentication → Attack Protection 🔎 | CAPTCHA activado/desactivado y proveedor; protección contra contraseñas filtradas | Estado (el asesor ya marcó las contraseñas filtradas como desactivadas) |
| Authentication → Rate Limits | Mails por hora, registros e ingresos por IP, verificaciones de código | Cada número |
| Authentication → SMTP / Emails | SMTP propio configurado; remitente | Sí/no, dominio del remitente |
| Authentication → Email Templates | Cuál versión de las plantillas está pegada | "Nuevas (code) / anteriores / predeterminadas" |
| Authentication → URL Configuration | URL del sitio y lista de redirecciones permitidas | Que **solo** figuren hosts de `lagunear.com.ar` |
| Authentication → Multi-Factor | TOTP habilitado | Sí/no (el panel del dueño lo exige) |

**Dato oficial relevante.** Con SMTP propio, Supabase impone por defecto un tope bajo de **30 mails por hora** y se ajusta en "Rate Limits" (documentación de Supabase). Eso protege contra abuso y también **limita cuántos registros y recuperaciones por hora aguanta Lagunear**; hay que mirarlo antes del piloto.

### Decisión recomendada sobre el CAPTCHA de Supabase: **NO activarlo en la Fase A**

Supabase permite CAPTCHA con Turnstile en registro, ingreso y recuperación de contraseña, **pero cuando está activo, cada una de esas llamadas debe enviar un token**. En el código actual, estas llamadas no lo envían (✅ buscado en el repo):

| Archivo | Llamada |
| --- | --- |
| `src/modules/auth/actions.ts` | ingreso del panel y del dueño de plataforma (`signInWithPassword`); registro por invitación (`signUp`) |
| `src/modules/guest-accounts/actions.ts` | registro de huésped (`signUp`), reenvío de código (`resend`, 2 lugares), ingreso (`signInWithPassword`), recuperar contraseña (`resetPasswordForEmail`) |

**Si se activara hoy, nadie podría ingresar, incluido el dueño de la plataforma.** Hace falta primero un cambio de código y probarlo en staging. Por eso pasa a la **Fase E**. Si alguien lo activa por error, se revierte apagando el interruptor en el panel de Supabase (por eso el 2FA de A2 tiene que estar bien resuelto: si te trabás afuera del panel, no podés revertir).

**Cómo comprobar la tarea A7.** Tabla completa devuelta. **Revertir:** no aplica.

---

## A8 · Diseñar límites de frecuencia en Vercel (no se aplica en esta etapa)

**Qué hay hoy.** No pude leer las reglas del firewall de Vercel (la API me negó el acceso). Hay que mirarlas en el panel y sacar captura.

**Antes de diseñar, dos verificaciones.**

1. **¿Cloudflare "proxea" el dominio?** En Cloudflare → DNS, los registros de `lagunear.com.ar` pueden tener la nube **naranja** (proxy activo) o **gris** (solo DNS) 🔎. Si está naranja, Vercel ve la IP de Cloudflare y no la del visitante: **una regla por IP bloquearía a todos a la vez**. Me tenés que decir cuál es.
2. **Límites del plan.** Según la documentación de Vercel, el límite de frecuencia está disponible en todos los planes, pero en Hobby hay un tope muy bajo de reglas (las fuentes difieren entre "3 reglas" y "1 regla de frecuencia"). 🔎 Confirmalo en el panel. Si estás en Hobby, A1 ya te pidió subir a Pro por el uso comercial.

**Reglas propuestas** (punto de partida; **sin datos reales de tráfico todavía**, se ajustan con el tiempo):

| # | Qué proteger | Condición 🔎 | Límite propuesto por IP | Acción inicial |
| --- | --- | --- | --- | --- |
| 1 | Consulta de reserva por código | ruta `/consultar` | 10 por minuto | **Solo registrar (Log)** |
| 2 | Reservar | ruta `/reservar` | 20 por minuto | Solo registrar |
| 3 | Ingreso y registro | rutas `/auth/*` en `app.`, `admin.` y `cuenta.` | 10 por minuto | Solo registrar |
| 4 | Red de seguridad general | todas las rutas | 300 por minuto | Solo registrar |
| — | **Excluir** | `/api/webhooks/*` (Mercado Pago) y `/api/cron/*` | sin límite por IP | — |

**Cómo se crearía** (cuando lo autorices): Vercel → proyecto → **Firewall** → agregar regla personalizada 🔎 → nombre, condiciones, acción "Rate limit" con ventana de 60 segundos y el límite de la tabla, clave = IP del visitante 🔎 → guardar y **publicar los cambios** 🔎. Primero en modo **registrar** durante unos días; si no hay falsos positivos, cambiar a **bloquear con respuesta 429**.

**Cómo comprobar.** Desde una terminal se envían unas 15 solicitudes seguidas a `/consultar` con datos inválidos (barato, no escribe nada). En modo registro, el panel de Firewall las muestra como coincidencias. En modo bloqueo, las últimas devuelven 429. Se hace sobre staging cuando exista; en producción, con tu autorización.

**Cómo revertir.** En Firewall, desactivás o borrás la regla y publicás. Los cambios tienen historial de versiones 🔎.

**Lo que esto NO cubre.** El firewall de Vercel solo ve el tráfico que pasa por Vercel. **Las funciones públicas de la base se pueden llamar directo a Supabase** con la clave pública, sin pasar por Vercel. Eso se cierra con contadores dentro de la base (Fase E).

---

## A9 · Backups y procedimiento de emergencia

**Para qué.** Hoy no hay backups confirmados ni qué hacer si perdés el acceso o te vulneran una cuenta (R-05).

### A9a · Backups

| Paso | Dónde | Qué hacer |
| --- | --- | --- |
| 1 | Supabase → organización → Billing 🔎 | Confirmar plan (A1). Si es Free: decidir pasar a **Pro** 💲 (D3) |
| 2 | Supabase → proyecto → Database → **Backups** 🔎 | Con Pro debería haber backups diarios con retención de varios días (la documentación oficial cita 7 días; 🔎 confirmalo) |
| 3 | Misma pantalla | **Point-in-Time Recovery** es un complemento aparte y caro (💲, ver ADR); **no se activa ahora**, se decide antes del piloto |
| 4 | — | Anotar fecha y hora del último backup visible |

**Comprobar.** Captura de la lista de backups. **La prueba que cuenta es restaurar uno** en un proyecto de prueba; eso se hace en la Fase F con el staging, no se improvisa en producción. **Revertir:** bajar de plan.

### A9b · Procedimiento de emergencia

Documento a crear **cuando lo apruebes** (yo lo redacto en `docs/`; vos aportás los datos). Contenido:

1. **Perdí el celular o el 2FA**: dónde están los códigos de recuperación de cada cuenta (no los códigos mismos).
2. **El dueño de la plataforma perdió el factor TOTP**: cómo recuperarlo. La plataforma permite un solo dueño con 2FA obligatorio, así que perderlo bloquea el panel `admin.`. Hay que ver en el panel de Supabase si un administrador del proyecto puede quitar el factor de ese usuario y volver a enrolarlo 🔎. **No lo ensayamos en producción**; se prueba en staging.
3. **Sospecha de cuenta comprometida**: lista de claves a rotar y dónde viven (Supabase, Vercel, Resend, Mercado Pago, Cloudflare, `PAYMENT_TOKEN_KEY`). Aviso importante: `PAYMENT_TOKEN_KEY` cifra los tokens de Mercado Pago de cada cliente y **no se puede cambiar sin que todos reconecten** (está anotado en el comentario de la variable en Vercel).
4. **Cómo poner el sitio en mantenimiento** o pausar el despliegue 🔎.
5. A quién llamar (soporte de cada servicio) y datos de la cuenta.

**Comprobar.** Que el documento exista y que vos puedas ejecutar el paso 1 y el 4 sin ayuda.

---

## 3. Registro de evidencias (plantilla)

Una fila por tarea. Me la completás o me mandás las capturas.

| Tarea | Fecha y hora | Qué se cambió (valor anterior → nuevo) | Evidencia (captura) | Verificación hecha | ¿Se revirtió? |
| --- | --- | --- | --- | --- | --- |
| A1 | | | | | |
| A2 | | | | | |
| A3 | | | | | |
| A4 | | | | | |
| A5 | | | | | |
| A6a / A6b | | | | | |
| A7 | | | | | |
| A8 | | | | | |
| A9a / A9b | | | | | |

## 4. Criterio de cierre de la Fase A

La Fase A se cierra solo si:

- [ ] A1: los cinco planes están anotados y las decisiones D1, D2 y D3 tomadas.
- [ ] A2: 2FA activo en las 8 cuentas, con recuperación guardada en dos lugares.
- [ ] A3: un cambio en `main` **no** llegó a producción hasta la promoción manual (prueba hecha).
- [ ] A4: la API muestra `main` como protegida (si el plan lo permite), o hay decisión documentada de no hacerlo.
- [ ] A5: un Pull Request de prueba mostró el botón bloqueado mientras corría el CI.
- [ ] A6: el widget existe y Turnstile está activo en producción con prueba real (o queda explícitamente pospuesto).
- [ ] A7: la tabla de Supabase Auth está completa.
- [ ] A8: reglas diseñadas, captura del firewall y respuesta sobre la nube naranja/gris. Aplicadas en modo registro **solo si lo autorizás**.
- [ ] A9a: backups visibles. A9b: documento de emergencia redactado.
- [ ] Cada tarea tiene su evidencia en la plantilla.

## 5. Qué NO se hace durante la Fase A

- No se activa CAPTCHA en Supabase Auth (ver A7).
- No se toca la base de datos ni se aplican migraciones.
- No se cambia código funcional.
- No se conecta Mercado Pago ni se cargan sus variables.
- No se crean entornos nuevos (eso es la Fase B).
- No se pegan secretos en el chat.

## 6. Fuentes consultadas (2026-11-17)

Los nombres de opciones y los límites de plan deben confirmarse en cada panel.

- GitHub, ramas protegidas: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
- GitHub, rulesets: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- GitHub, discusión sobre planes y ramas protegidas: https://github.com/orgs/community/discussions/72725
- Vercel, repositorios Git y rama de producción: https://vercel.com/docs/git
- Vercel, Deployment Checks: https://vercel.com/docs/deployment-checks
- Vercel, guía de GitHub Actions: https://vercel.com/guides/how-can-i-use-github-actions-with-vercel
- Vercel, uso justo (Hobby no comercial): https://vercel.com/docs/limits/fair-use-guidelines
- Vercel, límite de frecuencia del WAF: https://vercel.com/docs/security/vercel-waf/rate-limiting
- Supabase, CAPTCHA: https://supabase.com/docs/guides/auth/auth-captcha
- Supabase, límites de Auth: https://supabase.com/docs/guides/auth/rate-limits
- Cloudflare Turnstile: https://developers.cloudflare.com/turnstile/get-started
- Cloudflare Turnstile, widgets: https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/
