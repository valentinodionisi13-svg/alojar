/**
 * Static guards for the R-02 remediation (docs/audit/R02_PERMISSION_REMEDIATION.md). No database is needed.
 *  - The migrations that were already applied are never edited (rule 20): their SHA-256 is pinned here.
 *  - The six R-02 migrations exist, in order, after every earlier one, and each has its reversal.
 *  - scripts/test-db.sh lists exactly those six files.
 *  - Nothing grants broad privileges by accident: no "grant all", nothing to anon or PUBLIC (one documented exception), and
 *    service_role only gets column-level SELECT and EXECUTE.
 * The behaviour of the privileges is tested by scripts/test-db.sh (supabase/tests/phase8 and phase9).
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");

/** SHA-256 of the migrations that existed before R-02 and may already be applied. */
const APPLIED = {
  "20261111000001_core_schema.sql": "8d5e9232ec7d6f5c4de0f59ecd00652ffdb52f5c68a3aaea160df27ea94d30d6",
  "20261111000002_functions_and_triggers.sql": "4fa0860e41f672fc86aa2203a06e3ad883c9c6ed0b4c0ce92ea1fc63ed9306e7",
  "20261111000003_rls_and_grants.sql": "3370f6054b138de2e4aad9adbfb0f14886c4a81a69ed7ac610ed0be8e34549a2",
  "20261111000004_rpc_functions.sql": "32959e47025fe777dd3a3a7c9d377acf2e2b5634b76a9d4403ad1237c231b71a",
  "20261111000005_seed_permissions_and_plans.sql": "f39078fc3b9aeacc0d80cef8aa8002aac32386ffc8805dcf724cb5d57515af18",
  "20261111000006_profile_email.sql": "7b6619049b87265121ed52f77e82b4889cf2e989f204bc6a0a86e8dc2c165cdb",
  "20261111000007_accommodations.sql": "be656c2e61ae17b66ad5ef3836c089c5307d579f04aefeec4f367173b589f85a",
  "20261111000008_bookings.sql": "db7f7941f5977df20d8377bd5c5c15a92926270ef708a93f955ec8e68d288dd9",
  "20261111000009_payments.sql": "2079b97f7e0099059d37021cc9d257933a8bdf5d7541312a18ee1168cb5fb9b2",
  "20261111000010_mercadopago.sql": "5a1b87bf711b10bc83f8878cf7c85e0d0e5fca5f8f5983241af26b2abf079968",
  "20261111000011_public_sites.sql": "55261e6ba5f3bfffdad9559285497ecf6eaff1954c895caeb615f190f795f9e7",
  "20261111000012_public_checkout.sql": "71192255aa49eee45516e7992b27cd5920fa186afab5c0a0424eede9656112bc",
  "20261111000013_booking_lookup.sql": "906e589b7114b2b395eeaa8cd8d9a86bbffcdf3b9ba693283141d9d5f89f5aeb",
  "20261111000014_site_media.sql": "cab4fa6c8285354d9df4a6310e84460490c61fd0e6c0b49f36e76bd2af5da74d",
  "20261114000001_plan_prices.sql": "a377ebe6389a0a16df096de143df7ec19959780b2c23c45994f50f77d45ae692",
  "20261114000002_platform_dashboard.sql": "f3b22107121992b8c637f9473e6d74f880595796d736a2abb772935bfb00de52",
  "20261114000003_payment_reversals_and_fresh_mfa.sql": "6b38e77224cbcd3b7b622339a6fe9bdf24c9bc0f534fe9a54295c9757ee244f8",
  "20261114000004_mfa_window_thirty_minutes.sql": "266abc704fcf6feb8cf982427085dbd8380a00a571237b5ad1a5998f8f7a6024",
  "20261116000001_guest_accounts.sql": "215f6938826b08c012aa55da1c125804864fc760efd57cff6e47bec2b567bd2a",
} as const;

const R02 = [
  "20261118000001_restore_table_privileges.sql",
  "20261118000002_guard_guest_account_link.sql",
  "20261118000003_lock_default_privileges.sql",
  "20261118000004_service_role_minimum_grants.sql",
  "20261118000005_service_role_revoke_excess.sql",
  "20261118000006_service_role_closed_defaults.sql",
] as const;
const REVERSALS = ["R_M1.sql", "R_M1b.sql", "R_M2.sql", "R_M3a.sql", "R_M3b.sql", "R_M2b.sql"] as const;

const sql = (name: string) => readFileSync(join(MIGRATIONS, name), "utf8");
/** The statements of a SQL file, without comments. */
const statements = (name: string) =>
  sql(name)
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);

describe("R-02 migrations", () => {
  it("never edits a migration that was already applied", () => {
    for (const [name, expected] of Object.entries(APPLIED)) {
      const actual = createHash("sha256").update(readFileSync(join(MIGRATIONS, name))).digest("hex");
      expect(actual, `${name} changed: an applied migration must never be edited (rule 20)`).toBe(expected);
    }
  });

  it("has exactly the six R-02 migrations after every earlier one, in order", () => {
    const all = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
    expect(all.slice(0, Object.keys(APPLIED).length)).toEqual(Object.keys(APPLIED));
    expect(all.slice(Object.keys(APPLIED).length)).toEqual([...R02]);
    expect(existsSync(join(ROOT, "supabase", "proposed"))).toBe(false);
  });

  it("has a reversal for each migration, and scripts/test-db.sh lists the same six files", () => {
    for (const name of REVERSALS) expect(existsSync(join(ROOT, "supabase", "reversals", name)), name).toBe(true);
    const runner = readFileSync(join(ROOT, "scripts", "test-db.sh"), "utf8");
    const listed = runner.match(/R02_FILES=\(([^)]*)\)/)?.[1].split(/\s+/).filter(Boolean);
    expect(listed).toEqual([...R02]);
  });

  it("grants nothing to anon or PUBLIC, except the one documented default for the extensions schema", () => {
    const offenders: string[] = [];
    for (const name of R02) {
      for (const st of statements(name)) {
        if (!/^(grant|alter default privileges)\b/i.test(st)) continue;
        if (!/\bto\b.*\b(anon|public)\b/i.test(st)) continue;
        if (st === "alter default privileges for role postgres in schema extensions grant execute on functions to public") continue;
        offenders.push(`${name}: ${st}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never uses grant all, and gives authenticated only SELECT, DELETE and column-level INSERT and UPDATE", () => {
    for (const name of R02) {
      for (const st of statements(name)) {
        if (!/^grant\b/i.test(st)) continue;
        expect(st, `${name}: ${st}`).not.toMatch(/^grant all\b/i);
        if (/\bto authenticated\b/i.test(st) && !/\bexecute\b/i.test(st)) {
          // every insert/update has a column list
          expect(st, `${name}: ${st}`).not.toMatch(/\b(insert|update)(?! \()\b(?=,| on\b)/i);
          expect(st, `${name}: ${st}`).not.toMatch(/\b(truncate|references|trigger|maintain)\b/i);
        }
      }
    }
  });

  it("gives service_role only column-level SELECT and the eleven EXECUTE grants", () => {
    for (const name of R02.slice(3)) {
      for (const st of statements(name)) {
        if (!/^grant\b/i.test(st) || !/\bto service_role\b/i.test(st)) continue;
        expect(st, `${name}: ${st}`).toMatch(/^grant select \([a-z_, ]+\) on public\.[a-z_]+ to service_role$/i);
      }
    }
    const m3b = sql(R02[4]);
    const named = m3b.match(/proname in \(([^)]*)\)/)?.[1].match(/'[a-z_]+'/g) ?? [];
    expect(named.length).toBe(11);
  });
});
