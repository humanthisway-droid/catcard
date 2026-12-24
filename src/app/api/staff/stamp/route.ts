import { NextRequest, NextResponse } from "next/server";
import { hasValidStaffSession, unauthorizedResponse } from "@/lib/auth";
import { ConfigError } from "@/lib/env";
import {
  MAX_STAMPS,
  WalletApiError,
  WalletRequestError,
  addStampToCard,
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
    const card = await addStampToCard(objectId);
    const message =
      card.stamps >= MAX_STAMPS
        ? "Stamp added! Card reached 10 / 10 — ready for a free coffee."
        : `Stamp added! Card now has ${card.stamps} / ${MAX_STAMPS} stamps.`;
    return NextResponse.json({ ...card, message });
  } catch (error) {
    if (error instanceof WalletRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ConfigError || error instanceof WalletApiError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Could not add stamp to Google Wallet." },
      { status: 500 }
    );
  }
}
