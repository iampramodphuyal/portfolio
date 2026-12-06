import { NextRequest, NextResponse } from "next/server";
import { resolveGeo } from "@/util/geo";
import { readRequestSignals } from "@/util/request-signals";

export const runtime = "edge";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const geo = await resolveGeo(request.headers);
  return NextResponse.json(
    { ...geo, server: readRequestSignals(request.headers) },
    { headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } },
  );
}
