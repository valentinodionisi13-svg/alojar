import { NextResponse, type NextRequest } from "next/server";
import { completeMercadoPagoConnection } from "@/modules/payments";

/** Mercado Pago sends the owner back here after authorizing. The session and the state cookie are both required. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const result = await completeMercadoPagoConnection({ code: params.get("code"), state: params.get("state") });
  const url = request.nextUrl.clone();
  url.pathname = "/ajustes/cobros";
  url.search = `?result=${result}`;
  return NextResponse.redirect(url);
}
