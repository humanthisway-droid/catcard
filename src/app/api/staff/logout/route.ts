import { NextRequest, NextResponse } from "next/server";
import { clearStaffSessionCookie } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const response = NextResponse.json({ authenticated: false });
  clearStaffSessionCookie(request, response);
  return response;
}
