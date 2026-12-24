import { NextRequest, NextResponse } from "next/server";
import { hasValidStaffSession } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return NextResponse.json({
    authenticated: hasValidStaffSession(request),
  });
}
