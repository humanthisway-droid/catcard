import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isHttpsRequest } from "@/lib/auth";
import { ConfigError } from "@/lib/env";
import {
  CARD_COOKIE_NAME,
  WalletApiError,
  createOrGetCustomerCard,
  isValidCardUuid,
} from "@/lib/wallet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const existingCookie = request.cookies.get(CARD_COOKIE_NAME)?.value ?? "";
    const hasValidExisting = isValidCardUuid(existingCookie);
    const cardUuid = hasValidExisting ? existingCookie : crypto.randomUUID();

    const { saveUrl } = await createOrGetCustomerCard(cardUuid);
    const response = NextResponse.json({ saveUrl });

    if (!hasValidExisting) {
      response.cookies.set(CARD_COOKIE_NAME, cardUuid, {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttpsRequest(request),
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }

    return response;
  } catch (error) {
    if (error instanceof ConfigError || error instanceof WalletApiError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      {
        error:
          "Could not connect to Google Wallet. Please check your .env.local settings and Google Wallet Console permissions.",
      },
      { status: 500 }
    );
  }
}
