import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { mercadopagoEnv, processNotification, sendPaidEmail } from "@/modules/payments";

/** Public endpoint called by Mercado Pago. No session: the signature is the authentication. */
export async function POST(request: NextRequest) {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const admin = createAdminClient();
  const result = await processNotification(
    {
      headers: { signature: request.headers.get("x-signature"), requestId: request.headers.get("x-request-id") },
      query: request.nextUrl.searchParams,
      body,
    },
    {
      admin,
      secret: mercadopagoEnv.webhookSecret,
      tokenKey: mercadopagoEnv.tokenKey,
      log: (event, fields) => logger.warn({ event, code: fields.code }),
      onPaid: ({ linkId }) => sendPaidEmail(admin, linkId),
    },
  );
  return new NextResponse(null, { status: result.status });
}
