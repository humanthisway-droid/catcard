import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { NextRequest, NextResponse } from "next/server";
import { getStaffEnv } from "./env";

export const STAFF_COOKIE_NAME = "demo_cafe_staff_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const JWT_ISSUER = "demo-cafe-staff";
const JWT_AUDIENCE = "demo-cafe-staff";

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

interface LockoutState {
  failedAttempts: number;
  lockedUntilMs: number;
}

interface StaffGlobalState {
  __demoCafeStaffLockout?: LockoutState;
}

function getLockoutState(): LockoutState {
  const g = globalThis as typeof globalThis & StaffGlobalState;
  if (!g.__demoCafeStaffLockout) {
    g.__demoCafeStaffLockout = {
      failedAttempts: 0,
      lockedUntilMs: 0,
    };
  }
  return g.__demoCafeStaffLockout;
}

export function isHttpsRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https" || request.nextUrl.protocol === "https:") {
    return true;
  }
  // localhost.run omits X-Forwarded-Proto, so mark its HTTPS tunnel host as secure.
  const host = (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  return host.endsWith(".lhr.life");
}

export function getLoginLockoutRemainingMs(): number {
  const state = getLockoutState();
  const now = Date.now();
  if (state.lockedUntilMs > now) {
    return state.lockedUntilMs - now;
  }
  if (state.lockedUntilMs !== 0 && state.lockedUntilMs <= now) {
    // Lockout expired — reset counter cleanly
    state.failedAttempts = 0;
    state.lockedUntilMs = 0;
  }
  return 0;
}

export function recordFailedLoginAttempt(): {
  locked: boolean;
  attemptsRemaining: number;
  lockedUntilMs: number;
} {
  const state = getLockoutState();
  const now = Date.now();
  if (state.lockedUntilMs > now) {
    return {
      locked: true,
      attemptsRemaining: 0,
      lockedUntilMs: state.lockedUntilMs,
    };
  }

  state.failedAttempts += 1;
  if (state.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    state.lockedUntilMs = now + LOCKOUT_MS;
    return {
      locked: true,
      attemptsRemaining: 0,
      lockedUntilMs: state.lockedUntilMs,
    };
  }

  return {
    locked: false,
    attemptsRemaining: MAX_FAILED_ATTEMPTS - state.failedAttempts,
    lockedUntilMs: 0,
  };
}

export function resetFailedLoginAttempts(): void {
  const state = getLockoutState();
  state.failedAttempts = 0;
  state.lockedUntilMs = 0;
}

export function verifyPinConstantTime(submittedPin: string, expectedPin: string): boolean {
  const submittedHash = crypto.createHash("sha256").update(submittedPin, "utf8").digest();
  const expectedHash = crypto.createHash("sha256").update(expectedPin, "utf8").digest();
  return crypto.timingSafeEqual(submittedHash, expectedHash);
}

export function signStaffSessionToken(): string {
  const { sessionSecret } = getStaffEnv();
  return jwt.sign({ role: "staff" }, sessionSecret, {
    algorithm: "HS256",
    expiresIn: SESSION_TTL_SECONDS,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

export function isStaffSessionValid(token: string | undefined): boolean {
  if (!token) {
    return false;
  }
  let sessionSecret: string;
  try {
    sessionSecret = getStaffEnv().sessionSecret;
  } catch {
    return false;
  }
  try {
    const decoded = jwt.verify(token, sessionSecret, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    return (
      typeof decoded === "object" &&
      decoded !== null &&
      (decoded as Record<string, unknown>).role === "staff"
    );
  } catch {
    return false;
  }
}

export function hasValidStaffSession(request: NextRequest): boolean {
  const token = request.cookies.get(STAFF_COOKIE_NAME)?.value;
  return isStaffSessionValid(token);
}

export function attachStaffSessionCookie(
  request: NextRequest,
  response: NextResponse,
  token: string
): void {
  response.cookies.set(STAFF_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: isHttpsRequest(request),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearStaffSessionCookie(
  request: NextRequest,
  response: NextResponse
): void {
  response.cookies.set(STAFF_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: isHttpsRequest(request),
    path: "/",
    maxAge: 0,
  });
}

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json(
    { error: "Staff login required. Please log in with your PIN." },
    { status: 401 }
  );
}
