import { NextRequest, NextResponse } from "next/server";
import {
  attachStaffSessionCookie,
  getLoginLockoutRemainingMs,
  recordFailedLoginAttempt,
  resetFailedLoginAttempts,
  signStaffSessionToken,
  verifyPinConstantTime,
} from "@/lib/auth";
import { ConfigError, getStaffEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const remainingMs = getLoginLockoutRemainingMs();
    if (remainingMs > 0) {
      const waitMinutes = Math.ceil(remainingMs / 60000);
      return NextResponse.json(
        {
          error: `Too many wrong PIN attempts. Login is blocked. Try again in ${waitMinutes} minute${waitMinutes === 1 ? "" : "s"}.`,
        },
        { status: 429 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const pin =
      typeof body === "object" &&
      body !== null &&
      typeof (body as Record<string, unknown>).pin === "string"
        ? ((body as Record<string, unknown>).pin as string)
        : "";

    if (!pin || pin.length > 64) {
      return NextResponse.json({ error: "Please enter the staff PIN." }, { status: 400 });
    }

    const { staffPin } = getStaffEnv();

    if (!verifyPinConstantTime(pin, staffPin)) {
      const result = recordFailedLoginAttempt();
      if (result.locked) {
        return NextResponse.json(
          {
            error:
              "Too many wrong PIN attempts (5). Login is blocked for 15 minutes.",
          },
          { status: 429 }
        );
      }
      return NextResponse.json(
        {
          error: `Wrong PIN. ${result.attemptsRemaining} attempt${result.attemptsRemaining === 1 ? "" : "s"} remaining before lockout.`,
        },
        { status: 401 }
      );
    }

    resetFailedLoginAttempts();
    const token = signStaffSessionToken();
    const response = NextResponse.json({ authenticated: true });
    attachStaffSessionCookie(request, response, token);
    return response;
  } catch (error) {
    if (error instanceof ConfigError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Could not complete login. Please check .env.local." },
      { status: 500 }
    );
  }
}
