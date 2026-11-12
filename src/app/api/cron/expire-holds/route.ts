import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Releases the dates of bookings whose payment window ended. Called by Vercel Cron with CRON_SECRET. */
export async function GET(request: NextRequest) {
  if (!authorized(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  const { data, error } = await createAdminClient().rpc("expire_held_bookings");
  if (error) {
    logger.error({ event: "cron.expire_holds_failed", code: error.code ?? "unknown" });
    return new NextResponse(null, { status: 500 });
  }
  logger.info({ event: "cron.expire_holds", count: typeof data === "number" ? data : 0 });
  return NextResponse.json({ released: data ?? 0 });
}
