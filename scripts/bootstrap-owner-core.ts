/**
 * Logic of the platform-owner registration helper. No network, no database, no secrets: it receives the Auth admin
 * lookup as a parameter, so it has no way to reach a table. It checks a person and prepares one SQL statement;
 * it never writes anything.
 *
 * It also identifies WHICH Supabase project it is about to ask, and refuses unless the operator states that project
 * separately (PLATFORM_OWNER_EXPECTED_PROJECT_REF). The statement it prints is useless anywhere else (the user id
 * must exist in that project's auth.users), but a person pasting it needs to be sure where it belongs.
 */
import { isLocalHostname } from "./lib/local-only";

// A real UUID only (version 1 to 8, RFC variant): the id ends up inside a statement that a person pastes and runs.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AuthFactorLike = { factor_type?: string; status?: string };
export type AuthUserLike = { factors?: AuthFactorLike[] | null };
/** The only thing this helper may ask of Supabase: who is this Auth user? (`supabase.auth.admin` satisfies it.) */
export type AuthAdminLookup = {
  getUserById: (id: string) => Promise<{ data: { user: AuthUserLike | null } | null; error: { message?: string } | null }>;
};

export function parseOwnerUserId(value: string | undefined): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new Error("PLATFORM_OWNER_USER_ID no es un UUID válido (se esperan 36 caracteres con el formato 8-4-4-4-12, sin espacios ni comillas).");
  }
  return value.toLowerCase();
}

/** The variable where the operator states, on purpose and apart from the URL, which project this run is meant for. */
export const EXPECTED_PROJECT_VARIABLE = "PLATFORM_OWNER_EXPECTED_PROJECT_REF";
/** What stands for "the local stack" (it has no project ref). Real refs are 20 characters, so this cannot collide with one. */
export const LOCAL_PROJECT = "local";

/** Reads the four variables. The error names the missing ones and never prints a value. */
export function readEnvironment(env: Record<string, string | undefined>): { url: string; secret: string; userId: string; expectedRef: string } {
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "PLATFORM_OWNER_USER_ID", EXPECTED_PROJECT_VARIABLE].filter((name) => !env[name]);
  if (missing.length > 0) {
    const hint = missing.includes(EXPECTED_PROJECT_VARIABLE)
      ? ` ${EXPECTED_PROJECT_VARIABLE} es el project ref del proyecto donde vas a registrar al dueño: copialo del panel de Supabase (Project Settings → General → Reference ID), NO de .env.local ni de esta salida. Sin esa confirmación no se genera ninguna sentencia.`
      : "";
    throw new Error(`Faltan variables de entorno: ${missing.join(", ")}.${hint}`);
  }
  return {
    url: env.NEXT_PUBLIC_SUPABASE_URL as string,
    secret: env.SUPABASE_SECRET_KEY as string,
    userId: env.PLATFORM_OWNER_USER_ID as string,
    expectedRef: env[EXPECTED_PROJECT_VARIABLE] as string,
  };
}

/** The Supabase project the URL points to: a hosted one (host and 20-character ref) or the local stack (no ref). */
export type TargetProject = { kind: "hosted"; host: string; ref: string } | { kind: "local"; host: string; ref: null };

// Hosted projects are reached at https://<ref>.supabase.co, and the ref is the first label (20 lowercase letters or digits).
const HOSTED_HOST = /^([a-z0-9]{20})\.supabase\.co$/;
const EXPECTED_FORMAT = /^(?:[a-z0-9]{20}|local)$/;

/**
 * Works out which project the URL points to, from the URL alone, and refuses what it cannot identify with certainty
 * (a custom domain, another suffix, a non-default port, credentials, a path). It never invents a ref and never prints the URL.
 */
export function identifyProject(rawUrl: string): TargetProject {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL no es una URL válida. No se generó ninguna sentencia.");
  }
  if (url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL debe ser solo la dirección (sin credenciales, ruta, parámetros ni fragmento). No se generó ninguna sentencia.");
  }
  if (isLocalHostname(url.hostname)) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("NEXT_PUBLIC_SUPABASE_URL: esquema no admitido. No se generó ninguna sentencia.");
    return { kind: "local", host: url.host, ref: null };
  }
  const match = url.protocol === "https:" && url.port === "" ? HOSTED_HOST.exec(url.hostname) : null;
  if (!match) {
    throw new Error(
      `No se puede determinar con certeza el proyecto de Supabase de ${url.hostname === "" ? "(sin host)" : url.hostname}: solo se aceptan https://<project-ref>.supabase.co ` +
        "(project ref de 20 caracteres) o el stack local. Un dominio propio u otro tipo de dirección no permite verificar el destino. No se generó ninguna sentencia.",
    );
  }
  return { kind: "hosted", host: url.hostname, ref: match[1] };
}

/**
 * The gate. Identifies the project from the URL and compares it with the project the operator confirmed in a separate
 * variable. Nothing is inferred from the URL on the "expected" side. Runs BEFORE any request to Supabase.
 */
export function verifyTargetProject(rawUrl: string, expectedRefInput: string | undefined): TargetProject {
  const expected = expectedRefInput ?? "";
  if (!EXPECTED_FORMAT.test(expected)) {
    throw new Error(
      `${EXPECTED_PROJECT_VARIABLE} no tiene un formato válido: se espera el project ref (20 letras minúsculas o números, sin espacios ni comillas) o "${LOCAL_PROJECT}" para el stack local. No se generó ninguna sentencia.`,
    );
  }
  const project = identifyProject(rawUrl);
  const actual = project.kind === "local" ? LOCAL_PROJECT : project.ref;
  if (actual !== expected) {
    throw new Error(
      `El proyecto al que apunta NEXT_PUBLIC_SUPABASE_URL (${project.kind === "local" ? `stack local, ${project.host}` : `host ${project.host}, project ref ${project.ref}`}) ` +
        `NO coincide con el confirmado en ${EXPECTED_PROJECT_VARIABLE} (${expected}). No se consultó nada ni se generó ninguna sentencia: revisá cuál es el proyecto correcto.`,
    );
  }
  return project;
}

/**
 * Checks that the Auth user exists and has a verified TOTP factor, which is what makes the authentication level aal2
 * reachable (the panel requires it at every sign-in: proxy, server and database). Returns the validated id.
 */
export async function prepareOwnerRegistration(userIdInput: string | undefined, admin: AuthAdminLookup): Promise<string> {
  const userId = parseOwnerUserId(userIdInput);
  const { data, error } = await admin.getUserById(userId);
  if (error || !data?.user) throw new Error("No existe un usuario de autenticación con ese id.");
  const totp = (data.user.factors ?? []).filter((factor) => factor.factor_type === "totp");
  if (totp.length === 0) {
    throw new Error("Ese usuario no tiene un factor TOTP (aplicación autenticadora). Sin él no puede llegar al nivel de autenticación aal2 que exige el panel de la plataforma: configurá y verificá el factor primero.");
  }
  if (!totp.some((factor) => factor.status === "verified")) {
    throw new Error("Ese usuario tiene un factor TOTP sin verificar. Tiene que completar la verificación antes de ser dueño de la plataforma.");
  }
  return userId;
}

/** The single statement the authorized person runs as postgres. The id was validated as a UUID, so nothing else can get in. */
export function ownerInsertStatement(userId: string): string {
  return `insert into public.platform_owner (user_id) values ('${parseOwnerUserId(userId)}');`;
}

function describeProject(project: TargetProject): string[] {
  if (project.kind === "local") {
    return ["Proyecto de Supabase (confirmado): stack local", `  - host: ${project.host}`, `  - project ref: ninguno (confirmado con "${LOCAL_PROJECT}" en ${EXPECTED_PROJECT_VARIABLE})`];
  }
  return ["Proyecto de Supabase (confirmado):", `  - host: ${project.host}`, `  - project ref: ${project.ref} (coincide con ${EXPECTED_PROJECT_VARIABLE})`];
}

/** What was checked, in which project, what was NOT done, and what is still pending. Contains no key, token, full URL or email. */
export function describePreparation(userId: string, project: TargetProject): string {
  const where = project.kind === "local" ? "el stack local" : `el proyecto con project ref ${project.ref}`;
  return [
    ...describeProject(project),
    "",
    "Verificado con la API de autenticación de ese proyecto (solo lectura):",
    "  - el usuario existe",
    "  - tiene un factor TOTP verificado, lo que permite el nivel de autenticación aal2 que exige el panel",
    "",
    "Esta herramienta NO escribió nada en la base de datos y NO ejecutó la sentencia de abajo.",
    "",
    "Acción manual pendiente (la hace una persona autorizada):",
    `  1. Abrí el editor SQL de ${where} (corre como el rol postgres). Si el project ref que muestra el panel es otro, NO ejecutes la sentencia.`,
    "  2. Ejecutá exactamente esta sentencia:",
    "",
    `     ${ownerInsertStatement(userId)}`,
    "",
    '  3. Comprobá que devuelva "INSERT 0 1". La base rechaza un segundo dueño y a cualquier persona que ya tenga',
    "     membresía en una organización.",
    "",
    "Nota: aal2 se exige en cada ingreso (proxy, servidor y base). Esta verificación no ve la sesión de la persona,",
    "solo comprueba que su factor existe y está verificado.",
  ].join("\n");
}
