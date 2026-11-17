/**
 * Logic of the platform-owner registration helper. No network, no database, no secrets: it receives the Auth admin
 * lookup as a parameter, so it has no way to reach a table. It checks a person and prepares one SQL statement;
 * it never writes anything.
 */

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

/** Reads the three variables. The error names the missing ones and never prints a value. */
export function readEnvironment(env: Record<string, string | undefined>): { url: string; secret: string; userId: string } {
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "PLATFORM_OWNER_USER_ID"].filter((name) => !env[name]);
  if (missing.length > 0) throw new Error(`Faltan variables de entorno: ${missing.join(", ")}.`);
  return { url: env.NEXT_PUBLIC_SUPABASE_URL as string, secret: env.SUPABASE_SECRET_KEY as string, userId: env.PLATFORM_OWNER_USER_ID as string };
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

/** What was checked, what was NOT done, and what is still pending. Contains no key, token, URL or email. */
export function describePreparation(userId: string): string {
  return [
    "Verificado con la API de autenticación (solo lectura):",
    "  - el usuario existe",
    "  - tiene un factor TOTP verificado, lo que permite el nivel de autenticación aal2 que exige el panel",
    "",
    "Esta herramienta NO escribió nada en la base de datos y NO ejecutó la sentencia de abajo.",
    "",
    "Acción manual pendiente (la hace una persona autorizada):",
    "  1. Abrí el editor SQL del proyecto en Supabase (corre como el rol postgres).",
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
