# Hoja de ruta de implementación — orden, dependencias y compuertas

**Estado: PROPUESTA. No se ejecutó nada.** Fecha: 2026-11-17 · Rama: `claude/lagunear-project-audit-41vuae`.
Revisa el orden de fases A a G de la Parte 3 de `AUDITORIA_INTEGRAL_LAGUNEAR.md` y lo reemplaza si lo aprobás.
Documentos relacionados: `FASE_A_RUNBOOK.md`, `../architecture/ADR_STAGING.md` (en parte reemplazado), `R02_PERMISSION_REMEDIATION.md`, `../decisions/0026-staging-and-release-flow.md`, `../architecture/promotion-design.md`.

> **Actualización M3 (2026-11-18): esta hoja de ruta es anterior a ADR 0026.** Donde difiera, mandan `docs/decisions/0026-staging-and-release-flow.md` y `docs/architecture/promotion-design.md`. Lo que ya no vale tal como está escrito:
>
> - **Actualmente: `main` continúa siendo producción.** La Production Branch de Vercel es `main`, un push o una fusión a `main` puede desplegar a producción sin esperar al CI, y la rama `release` no existe. **Objetivo (ADR 0026): `main` como rama de integración y validación, y `release` como rama de producción**, con promoción explícita, validada y controlada. **Pendiente:** crear y configurar `release` y cambiar Vercel después de validar el procedimiento (fases pendientes de implementación y validación, con ensayo previo y tu aprobación). Donde este documento dice `production`, léase `release` como objetivo, no como estado actual.
> - **Actualmente no hay staging alojado.** Staging es local: Supabase local + datos sintéticos + CI/E2E. Los pasos que hablan de un segundo proyecto Supabase, un dominio de staging o mails de staging quedan **sin aplicar** hasta que se tome una decisión nueva (Supabase Free ya tiene sus 2 proyectos ocupados).
> - **Actualmente:** GitHub Free no permite proteger ramas en un repositorio privado; las reglas y verificaciones obligatorias no existen y el control es un procedimiento. **El CI no bloquea ningún despliegue de producción.**
> - **El historial de migraciones de producción (`alojar-dev`) no se modifica** (ADR 0026): la reparación de D7 no está autorizada; `supabase db push` y `supabase migration repair` están prohibidos contra producción.
> - **Actualmente** no hay promoción controlada: la rutina de `main` a `release` está **diseñada, no implementada**.
>
> Las secciones que siguen conservan el análisis original como registro histórico; solo valen como instrucción vigente las partes que no contradicen este aviso.

## 1. Veredicto sobre el orden original

*Registro histórico (2026-11-17): esta sección describe el análisis del orden original y no es una instrucción vigente; ver el aviso inicial.*

**El orden original es razonable pero tiene cinco problemas.** Los cinco se arreglan sin agregar fases, solo moviendo tareas.

| # | Problema del orden original | Corrección | Por qué |
| --- | --- | --- | --- |
| 1 | La Fase A incluía "CAPTCHA en Supabase Auth" | **Pasa a la Fase E** | Activarlo exige que **7 llamadas a Auth del código envíen un token** (panel, dueño de plataforma, invitación, registro, ingreso, reenvío y recuperación de huésped). Hoy ninguna lo envía: activarlo bloquearía **a todos, incluido el dueño**. Necesita código y prueba en staging, que solo existe después de la Fase B |
| 2 | Backups y procedimiento de emergencia estaban en la Fase F | **Pasan a la Fase A** (A9) | Son riesgo P1 que se cierra casi con una decisión de plan y un documento. Además, **toda migración posterior (Fase C) debería tener backup antes** |
| 3 | El tema legal y fiscal estaba al final (Fase G) | **Arranca ya, en paralelo** | Depende de terceros (abogado, contador) y tiene plazos largos. Es lo que más probablemente retrase el piloto |
| 4 | La corrección de permisos (R-02, Fase C) iba antes del staging o sin orden claro | **Se prepara ahora, se aplica después de B** | La base casi no tiene datos, así que el riesgo real es bajo; pero es la primera migración sin red de contención. Aplicarla primero en staging respeta la regla 23 y es el mejor ensayo de la rutina de promoción |
| 5 | El monitoreo (Fase F) esperaba al final | **Arranca después de la Fase A, en paralelo con B** | No depende de staging y vigila lo que ya está en línea |

**Lo que sí estaba bien:** A (proceso y cortafuegos) antes que todo; B (staging) antes de tocar base y pagos; D (pagos) después de B; el piloto con dinero real **solo** con cero P0 y P1 abiertos.

## 2. Orden revisado

| Fase | Contenido revisado | Riesgos que cierra | Compuerta de entrada |
| --- | --- | --- | --- |
| **Pista 0** (ya, en paralelo, sin tocar nada) | Pedir cotización a abogado y contador; revisar documentación de firma de Mercado Pago; reunir la información pendiente (sección 8) | R-12 (arranque) | Tu aprobación de esta hoja |
| **A** | A1 planes · A2 2FA · A3 compuerta de producción (`main → release`, diseñada y no construida) · A4 proteger ramas (no disponible en GitHub Free) · A5 Pull Requests y verificaciones (a mano) · A9 backups y emergencia · A7 revisión de Supabase Auth · A6 Turnstile en la app · A8 límites de Vercel (diseño y modo registro) | R-01 (parcial), R-03 (parcial), R-05, R-06 (parcial) | Aprobación del runbook; decisiones D1, D2, D3 |
| **B** | Staging **local** (ADR 0026; el staging alojado de `ADR_STAGING.md` no se construye) y reconciliación del historial de migraciones (**no autorizada**, ver el aviso de arriba) | R-01, R-10 | ADR aceptado; decisiones D4 a D7 |
| **C** | Corrección de permisos (M1 y M2) y pruebas con permisos reales de Supabase | R-02, parte de R-14 | Verificación local/CI lista (staging vigente, ADR 0026); backup verificado; D8 y D9 |
| **D** | Pagos: firma contrastada, sandbox, claims atómicos, alertas de pagos tardíos, conciliación, e2e | R-04 y derivados | Un entorno de pruebas con dominio propio (requiere un staging alojado, hoy inexistente: decisión pendiente); credenciales de Mercado Pago de prueba; C terminada |
| **E** | Abuso: contadores en la base, límite de retenciones por cuenta, consulta sin escrituras, **CAPTCHA de Supabase Auth con su código**, retirar la consulta por código al completar cuentas de huésped | R-03 (resto), R-06, R-07 | B y C terminadas; D12 |
| **F** | Operación: restauración de backup ensayada, monitoreo y alertas, CSP en modo reporte, alinear Node, fijar CLI, cobertura | R-05 (resto), R-09, R-11 | Staging y backups (A9) |
| **G** | Documentación al día, matriz de cumplimiento, textos legales definitivos, **piloto controlado** | R-12, R-13 | Cero P0 y P1 abiertos |

## 3. Dependencias

Flecha "→" significa "tiene que terminar antes de". Entre paréntesis, por qué.

| Tarea | Necesita antes | Habilita |
| --- | --- | --- |
| **A1 planes** | nada | A3, A4, A8, A9 y casi todos los costos |
| **A2 2FA** | nada | Todo lo demás (si te bloquean una cuenta, se frena todo). Obligatorio antes de A6 y A9 |
| **A3 compuerta de producción** | A1 | A4 (la regla protegería `main` y `release`, solo con un plan que lo permita), A6b, toda promoción posterior |
| **A4 proteger ramas** (no disponible en GitHub Free) | A1 (plan de GitHub), A3 | A5 |
| **A5 PR y verificaciones** | A4 | Todo cambio de código posterior |
| **A9 backups y emergencia** | A1, A2 | Fase C (backup previo), Fase F (restauración) |
| **A7 revisión de Auth** | A1, A2 | D12, Fase E |
| **A6a preparar Turnstile** | A2 | A6b |
| **A6b activar Turnstile** | A3 (para que el redeploy salga por el flujo nuevo: **pendiente, no está construido**), A6a | Fase E (que reutiliza el widget) |
| **A8 límites de Vercel** | A1, A3; verificar nube naranja/gris | Fase E |
| **B staging** (local; el alojado no se construye) | A1, A3 (diseñada, no construida), decisiones D3 a D7 (D3 a D5 y D7 sin aplicar, ver aviso) | C, D, E, F |
| **Reconciliación de historial (B)** | backup (A9) si se elige reparar | C |
| **C permisos** | B, A9 | E (las tablas y funciones nuevas siguen el modelo cerrado), D (conviene tener M2 antes de crear tablas de conciliación) |
| **D pagos** | B, cuenta de pruebas de Mercado Pago, C | G (piloto) |
| **E abuso** | B, C | G |
| **F restauración** | A9, B | G |
| **F monitoreo** | A1 | G |
| **G piloto** | **todas** las anteriores, legal y fiscal cerrados | — |

## 4. Qué se puede hacer en paralelo

| Vía | Qué | Quién |
| --- | --- | --- |
| **Vía tuya (paneles)** | A1, A2, A3, A4, A6a, A7, A9a | Vos, con mis pasos |
| **Vía mía (preparación sin tocar nada)** | Redactar procedimiento de emergencia (A9b), escribir las pruebas de R-02, preparar los archivos de migración y de pruebas en una rama, revisar la documentación de firma de Mercado Pago, preparar el e2e de reserva pública | Yo, solo en la rama de auditoría |
| **Vía de terceros (plazos largos)** | Abogado, contador y facturación electrónica; crear aplicación de pruebas en Mercado Pago; registrar el dominio de staging (solo si se decide un staging alojado) | Vos |
| **Documentación** | Actualizar los documentos desactualizados (R-13) | Yo, **después** de que los ADR estén aceptados, para no escribir dos veces |

Combinaciones seguras: A2 + Pista 0; A3 + A4 + A9a (son paneles distintos); B (creación de proyectos) + preparación de C; D (lectura de documentación de Mercado Pago) + cualquiera.

## 5. Tareas que NO deben empezar hasta completar otras

| No empezar… | …hasta que… | Motivo |
| --- | --- | --- |
| Activar CAPTCHA en Supabase Auth | El código envíe el token y esté probado en local y CI (staging vigente: Supabase local + CI/E2E, ADR 0026) | Bloquearía el ingreso de todos, incluido el dueño |
| Cargar solo una de las dos claves de Turnstile | Estén listas **las dos** | Cargar solo la secreta bloquea a todos los huéspedes |
| Activar Turnstile en producción | A2 (2FA) y A3 (flujo de despliegue: **pendiente, no está construido**) | Un redeploy de producción sin red de contención |
| Reglas de firewall en modo bloqueo | Semanas de datos en modo registro y verificación de nube naranja/gris | Una regla por IP detrás de un proxy bloquearía a todos |
| Aplicar M1 o M2 en producción | Verificado en el stack local y el CI (staging vigente: Supabase local + CI/E2E, ADR 0026), backup comprobado y tu aprobación; las migraciones de producción se aplican a mano, de a una | Regla 23 y primera migración sin red |
| Reparar el historial de migraciones de producción | Backup verificado y tu "ok" en ese momento | Toca metadatos de producción |
| Ejecutar `db push` contra producción | Historial reconciliado | Podría reaplicar migraciones |
| Conectar Mercado Pago real | Sandbox probado de punta a punta, backups, alertas de pagos tardíos | Es dinero real |
| Cargar variables de Mercado Pago en producción | Fase D | Hoy el sistema falla seguro sin ellas |
| Cambiar permisos por defecto (M2) | M1 probada | M2 cierra el comportamiento futuro |
| Piloto con dinero real | Cero P0 y P1 abiertos, legal y fiscal resueltos | Condición fijada en la misión |
| Actualizar documentos (R-13) | ADR aceptados | Evita retrabajo |

## 6. Compuertas de aprobación

Nada avanza sin una compuerta. Cada una es **tu "ok" explícito** sobre una evidencia concreta.

| Compuerta | Qué apruebo | Evidencia que te entrego |
| --- | --- | --- |
| **G0** (hoy) | Estos cuatro documentos como base de trabajo | Los documentos |
| **GA-n** | Cada tarea del runbook, una por una | Captura "antes", resultado "después", verificación |
| **GB** | ADR de staging | ADR 0026 (aceptado para documentación y protecciones locales); un staging alojado requeriría un ADR nuevo y costos confirmados |
| **GB-1** | *(sin aplicar)* Crear el segundo proyecto de Supabase y el entorno de pruebas: no se hace mientras no haya presupuesto ni una decisión nueva | Lista de variables por entorno (nombres, sin valores) |
| **GB-2** | *(no autorizada, ADR 0026: el historial de producción no se modifica; reabrirla exige una decisión nueva)* Reparar el historial de migraciones de producción (si D7 = reparar) | Backup verificado, comparación de esquemas |
| **GC-1** | Pruebas y archivos de migración de R-02 en una rama | Resultado de pruebas locales (28 fallos → 0) |
| **GC-2** | Verificar M1 y M2 en el staging local (Supabase local + CI/E2E, ADR 0026) | Consulta de catálogo antes y después |
| **GC-3** | Aplicar M1 y M2 en producción | Backup, humo manual, catálogo |
| **GD-n** | Cada paso de pagos; el primer pago real con monto mínimo | Resultado del sandbox, alertas funcionando |
| **GE-n** | Cada cambio de abuso; el CAPTCHA de Auth | Pruebas en local y CI (staging vigente: Supabase local + CI/E2E, ADR 0026) |
| **GF** | Restauración de backup ensayada | Tiempo y resultado |
| **GG** | Piloto | Checklist de producción completo y matriz de riesgos sin P0 ni P1 |

## 7. Estimación de esfuerzo y calendario (orientativa)

Son órdenes de magnitud, no compromisos. "Días" son días de trabajo efectivo; no incluyen esperas de terceros ni tu disponibilidad.

| Fase | Mi trabajo | Tu trabajo | Esperas típicas |
| --- | --- | --- | --- |
| Pista 0 | 0,5 día | 1 a 2 h por trámite | Abogado y contador: **semanas** |
| A | 1 a 2 días | 4 a 6 h | Espera de 2 ciclos de CI (unos 10 minutos cada uno) |
| B | 3 a 5 días | 2 a 4 h (paneles, dominio, claves) | Registro y propagación del dominio |
| C | 2 a 3 días | 1 h por compuerta | — |
| D | 5 a 8 días | 2 a 4 h | Alta de la aplicación de pruebas en Mercado Pago; confirmar la firma |
| E | 4 a 6 días | 1 a 2 h | — |
| F | 4 a 6 días | 2 a 3 h | Ensayo de restauración |
| G | 5 a 10 días | Variable | Revisión legal y fiscal |

**Camino crítico:** A → B → C → D → G, con el trámite legal corriendo en paralelo desde hoy. Orden de magnitud total: **de 5 a 8 semanas** hasta tener un piloto razonable, si no hay bloqueos de terceros. No lo tomes como fecha de entrega.

## 8. Decisiones que necesito de vos

| ID | Decisión | Recomendación | Cuándo la necesito | Bloquea |
| --- | --- | --- | --- | --- |
| D1 | Pasar GitHub a un plan que permita reglas de rama en repos privados | Sí, si el costo es bajo (precio a confirmar en la página oficial). **Hoy: sin contratar; GitHub Free, límite aceptado en ADR 0026** | Después de A1 | A4 (control técnico) |
| D2 | Pasar Vercel a Pro | Sí, **antes** de tener clientes reales (Hobby es de uso personal y no comercial) | Después de A1 | A8, B |
| D3 | Plan de Supabase y dónde vive el staging (misma organización Pro, u otra organización gratuita) | Pro y misma organización. **Hoy: Supabase Free y sin staging alojado (ADR 0026); se reabre solo con presupuesto** | Antes de B | A9a, B |
| D4 | *(solo si hay staging alojado)* Dominio de staging (separado o subdominio) | **Dominio separado**: evita que las sesiones de producción viajen a staging | Antes de B | B |
| D5 | *(solo si hay staging alojado)* Mails de staging (clave y remitente separados, o segundo dominio en Resend) | Clave y remitente separados | Antes de B | B |
| D6 | Renombrar el proyecto `alojar-dev` | ~~Sí~~ **No por ahora:** ADR 0026 mantiene `alojar-dev` como producción, sin renombrar | Durante B | — |
| D7 | Alinear el historial de migraciones de producción (reparar) o solo documentarlo | ~~Reparar~~ **Solo documentarlo:** ADR 0026 no modifica el historial; `migration repair` y `db push` están prohibidos contra producción | Durante B | `db push` seguro |
| D8 | Validar la migración de R-02 en una base local descartable | Sí | Ahora | GC-1 |
| D9 | Aplicar R-02 después de verificarlo en el staging local (Supabase local + CI/E2E, ADR 0026) y del backup, o antes | Después | Antes de C | GC-3 |
| D10 | Ventana para activar Turnstile en producción y quién prueba | Cuando A3 esté hecha | Antes de A6b | A6b |
| D11 | Valores iniciales de límites de frecuencia y arrancar en modo registro | Sí, modo registro primero | Antes de A8 | A8 |
| D12 | Activar el CAPTCHA de Supabase Auth (implica código) | Sí, en la Fase E | Antes de E | E |
| D13 | Permisos por defecto de secuencias | No tocarlos | Antes de C | — |
| D14 | `guests`: mantener el permiso de actualizar tres campos o quitarlo | Mantenerlo | Antes de C | — |
| D15 | Quién será el asesor legal y quién el contable | Definirlos ya | Ya | R-12, G |

## 9. Riesgos del propio plan

| Riesgo | Mitigación |
| --- | --- |
| Perder el acceso a una cuenta durante A2 | Códigos de recuperación en dos lugares **antes** de cambiar nada más |
| Que el control manual de A3 se saltee por apuro | Anotar en el Pull Request "CI verde: sí/no". Hoy nada obliga a cumplirlo: el CI no bloquea despliegues. La automatización (Deployment Checks, A3b) no está asumida en Vercel Hobby |
| Que A4 no se pueda cumplir por el plan de GitHub | **Es la situación actual** (ADR 0026): el único freno es el procedimiento manual de promoción, y se documenta como límite aceptado |
| Que el entorno local y producción se confundan | Las herramientas locales aceptan solo `localhost` y rechazan hosts remotos (ADR 0026, regla 24); lista de comprobación en cada promoción |
| Que los nombres de las opciones de los paneles hayan cambiado | Cada paso lleva 🔎; si algo no coincide, se frena y se envía una captura |
| Que los precios cambien | Todo precio está marcado "a confirmar"; se verifica antes de pagar |
| Que se subestime el trámite legal | Empieza hoy, en paralelo |
| Que una persona opere todo | Rutinas cortas, documentadas y ensayadas una vez; procedimiento de emergencia |

## 10. Criterios de salida por fase (verificables)

| Fase | Se considera cerrada cuando… |
| --- | --- |
| A | Se cumple la lista del runbook (sección 4 de `FASE_A_RUNBOOK.md`) |
| B | Se construye un staging alojado y se demuestran los 7 criterios de `ADR_STAGING.md`, o el dueño acepta formalmente el staging local de ADR 0026 (situación actual) |
| C | El catálogo de las 9 tablas coincide con la tabla esperada; las 713 + 28 comprobaciones pasan con permisos reales de Supabase; el e2e del CI sigue verde; se verificó en el staging local (Supabase local + CI/E2E, ADR 0026) y luego se aplicó en producción, a mano y con tu aprobación, con evidencia |
| D | Un pago de sandbox de punta a punta (reserva, pago, webhook, mail); un pago tardío genera alerta; un pago real de monto mínimo conciliado a mano |
| E | Las funciones públicas tienen límites dentro de la base con prueba; el CAPTCHA de Auth activo sin bloquear el ingreso del dueño; sin escrituras en la consulta por código |
| F | Restauración de backup ensayada y cronometrada; alerta al teléfono probada; CSP en modo reporte sin errores |
| G | Documentos al día; matriz de cumplimiento; textos legales; checklist de producción completo; cero P0 y P1 |

## 11. Qué haría primero, si me lo permitís

1. Que aprobés estos documentos (G0) o me digas qué cambiar.
2. Que contestes D8 y D15, y que empieces **A1 y A2** (no cuestan nada y desbloquean todo).
3. Que me autorices a preparar, solo en la rama de auditoría, el procedimiento de emergencia (A9b) y las pruebas de R-02.

**Sin tu aprobación no ejecuto, no aplico, no subo ni cambio nada.**
