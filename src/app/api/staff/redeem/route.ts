import { NextRequest, NextResponse } from "next/server";
import { hasValidStaffSession, unauthorizedResponse } from "@/lib/auth";
import { ConfigError } from "@/lib/env";
import {
  MAX_STAMPS,
  WalletApiError,
  WalletRequestError,
  redeemCustomerCard,
} from "@/lib/wallet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!hasValidStaffSession(request)) {
    return unauthorizedResponse();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const objectId =
    typeof body === "object" &&
    body !== null &&
    typeof (body as Record<string, unknown>).objectId === "string"
      ? ((body as Record<string, unknown>).objectId as string)
      : "";

  if (!objectId || objectId.length > 200) {
    return NextResponse.json(
      { error: "Missing or invalid card ID." },
      { status: 400 }
    );
  }

  try {
    const card = await redeemCustomerCard(objectId);
    return NextResponse.json({
      ...card,
      message: `Free coffee redeemed! Card reset to 0 / ${MAX_STAMPS} stamps.`,
    });
  } catch (error) {
    if (error instanceof WalletRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ConfigError || error instanceof WalletApiError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Could not redeem free coffee in Google Wallet." },
      { status: 500 }
    );
  }
}
