import fs from "node:fs";
import { GoogleAuth } from "google-auth-library";
import jwt from "jsonwebtoken";
import { ConfigError, getWalletEnv } from "./env";

const WALLET_BASE_URL = "https://walletobjects.googleapis.com/walletobjects/v1";
const WALLET_SCOPE = "https://www.googleapis.com/auth/wallet_object.issuer";
export const LOYALTY_CLASS_SUFFIX = "demo_cafe_stamp_card";
export const CARD_COOKIE_NAME = "demo_cafe_card_id";
export const MAX_STAMPS = 10;
export const STAMP_COOLDOWN_MS = 60 * 1000; // 1 minute

const LAST_VISIT_MODULE_ID = "last_visit";
const LAST_VISIT_STAMP_REGEX =
  /^(?:Redeemed )?(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/;

interface WalletGlobalState {
  __demoCafeCardLocks?: Set<string>;
  __demoCafeLastStampMs?: Map<string, number>;
}

function getCardLocks(): Set<string> {
  const g = globalThis as typeof globalThis & WalletGlobalState;
  if (!g.__demoCafeCardLocks) {
    g.__demoCafeCardLocks = new Set<string>();
  }
  return g.__demoCafeCardLocks;
}

function getLastStampMap(): Map<string, number> {
  const g = globalThis as typeof globalThis & WalletGlobalState;
  if (!g.__demoCafeLastStampMs) {
    g.__demoCafeLastStampMs = new Map<string, number>();
  }
  return g.__demoCafeLastStampMs;
}

export class WalletRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WalletRequestError";
    this.status = status;
  }
}

export interface LoyaltyCardSnapshot {
  objectId: string;
  stamps: number;
  lastVisit: string;
}

interface LoyaltyObjectResponse {
  id?: string;
  classId?: string;
  loyaltyPoints?: {
    balance?: {
      int?: number | string;
    };
  };
  textModulesData?: Array<{
    id?: string;
    header?: string;
    body?: string;
  }>;
}

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

interface HttpErrorLike {
  response?: {
    status?: number;
    data?: {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
  };
  code?: number | string;
  message?: string;
}

export class WalletApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletApiError";
  }
}

function sanitizeGoogleMessage(raw: string): string {
  return raw
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[account]")
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/[A-Za-z]:\\[^\s'"]+/g, "[path]")
    .replace(/\b\d{10,}\b/g, "[id]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

function describeGoogleError(step: string, error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return `Google Wallet error during ${step}.`;
  }
  const err = error as HttpErrorLike;
  const status = typeof err.response?.status === "number" ? err.response.status : undefined;
  const apiMsg = err.response?.data?.error?.message;
  const apiReason = err.response?.data?.error?.errors?.[0]?.reason;
  const apiStatus = err.response?.data?.error?.status;
  const code = typeof err.code === "string" || typeof err.code === "number" ? String(err.code) : "";
  const rawDetail = apiMsg || err.message || "";
  const safeDetail = sanitizeGoogleMessage(rawDetail);

  const hints: string[] = [];
  if (status === 401 || /invalid_grant|unauthorized|unauthenticated/i.test(rawDetail)) {
    hints.push("Check that your service account key is valid and your laptop clock is accurate.");
  } else if (status === 403 && /disabled|not been used|has not been used/i.test(rawDetail)) {
    hints.push("Enable the Google Wallet API in your Google Cloud project.");
  } else if (status === 403) {
    hints.push(
      "Add your service account email under Users in Google Pay & Wallet Console (Developer or Admin access) and double-check ISSUER_ID."
    );
  } else if (status === 400 && /logo|image|uri|sourceUri/i.test(rawDetail)) {
    hints.push("Check that LOGO_URL is a publicly reachable HTTPS PNG or JPG image.");
  } else if (status === 400) {
    hints.push("Double-check ISSUER_ID (numeric ID only) and LOGO_URL.");
  } else if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(`${code} ${rawDetail}`)) {
    hints.push("Your laptop could not reach Google's servers. Check your internet connection or firewall.");
  }

  const label = [
    `step: ${step}`,
    status ? `HTTP ${status}` : code ? `code ${code}` : "",
    apiStatus || apiReason || "",
  ]
    .filter(Boolean)
    .join(", ");

  const hintText = hints.length > 0 ? ` ${hints.join(" ")}` : "";
  const detailText = safeDetail ? ` (${safeDetail})` : "";
  return `Google Wallet failed (${label}).${hintText}${detailText}`;
}

export function isValidCardUuid(value: string): boolean {
  return UUID_V4_REGEX.test(value);
}

export function getClassId(issuerId: string): string {
  return `${issuerId}.${LOYALTY_CLASS_SUFFIX}`;
}

export function buildObjectId(issuerId: string, cardUuid: string): string {
  return `${issuerId}.${LOYALTY_CLASS_SUFFIX}_${cardUuid}`;
}

export function isValidObjectIdForIssuer(issuerId: string, objectId: string): boolean {
  const prefix = `${issuerId}.${LOYALTY_CLASS_SUFFIX}_`;
  if (!objectId.startsWith(prefix)) {
    return false;
  }
  const suffix = objectId.slice(prefix.length);
  return isValidCardUuid(suffix);
}

function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const err = error as HttpErrorLike;
  if (typeof err.response?.status === "number") {
    return err.response.status;
  }
  if (typeof err.code === "number") {
    return err.code;
  }
  return undefined;
}

function readServiceAccountKey(keyPath: string): ServiceAccountKey {
  let raw: string;
  try {
    raw = fs.readFileSync(keyPath, "utf8");
  } catch {
    throw new ConfigError("Could not read the service account key file.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError("The service account key file is not valid JSON.");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new ConfigError("The service account key file is missing required fields.");
  }

  const record = parsed as Record<string, unknown>;
  if (
    typeof record.client_email !== "string" ||
    !record.client_email.includes("@") ||
    typeof record.private_key !== "string" ||
    !record.private_key.includes("BEGIN PRIVATE KEY")
  ) {
    throw new ConfigError("The service account key file is missing required fields.");
  }

  return {
    client_email: record.client_email,
    private_key: record.private_key,
  };
}

function createAuthClient(credentials: ServiceAccountKey) {
  const auth = new GoogleAuth({
    credentials: {
      client_email: credentials.client_email,
      private_key: credentials.private_key,
    },
    scopes: [WALLET_SCOPE],
  });
  return auth.getClient();
}

export async function ensureLoyaltyClass(
  client: Awaited<ReturnType<typeof createAuthClient>>,
  issuerId: string,
  logoUrl: string
): Promise<string> {
  const classId = getClassId(issuerId);
  const classUrl = `${WALLET_BASE_URL}/loyaltyClass/${encodeURIComponent(classId)}`;

  try {
    await client.request({ url: classUrl, method: "GET" });
    return classId;
  } catch (error) {
    if (getHttpStatus(error) !== 404) {
      throw new WalletApiError(describeGoogleError("checking loyalty class", error));
    }
  }

  try {
    await client.request({
      url: `${WALLET_BASE_URL}/loyaltyClass`,
      method: "POST",
      data: {
        id: classId,
        issuerName: "Demo Cafe",
        programName: "Demo Cafe Stamp Card",
        programLogo: {
          sourceUri: { uri: logoUrl },
          contentDescription: {
            defaultValue: { language: "en-US", value: "Demo Cafe logo" },
          },
        },
        reviewStatus: "UNDER_REVIEW",
        hexBackgroundColor: "#3e2723",
      },
    });
  } catch (error) {
    if (getHttpStatus(error) !== 409) {
      throw new WalletApiError(describeGoogleError("creating loyalty class", error));
    }
  }

  return classId;
}

export async function ensureLoyaltyObject(
  client: Awaited<ReturnType<typeof createAuthClient>>,
  issuerId: string,
  cardUuid: string
): Promise<{ objectId: string; created: boolean }> {
  const classId = getClassId(issuerId);
  const objectId = buildObjectId(issuerId, cardUuid);
  const objectUrl = `${WALLET_BASE_URL}/loyaltyObject/${encodeURIComponent(objectId)}`;

  try {
    await client.request({ url: objectUrl, method: "GET" });
    return { objectId, created: false };
  } catch (error) {
    if (getHttpStatus(error) !== 404) {
      throw new WalletApiError(describeGoogleError("checking stamp card", error));
    }
  }

  try {
    await client.request({
      url: `${WALLET_BASE_URL}/loyaltyObject`,
      method: "POST",
      data: {
        id: objectId,
        classId,
        state: "ACTIVE",
        accountId: cardUuid,
        accountName: "Demo Cafe Member",
        barcode: {
          type: "QR_CODE",
          value: objectId,
        },
        loyaltyPoints: {
          label: "Stamps",
          balance: {
            int: 0,
          },
        },
        textModulesData: [
          {
            id: "last_visit",
            header: "Last visit",
            body: "Not yet stamped",
          },
        ],
      },
    });
    return { objectId, created: true };
  } catch (error) {
    if (getHttpStatus(error) === 409) {
      return { objectId, created: false };
    }
    throw new WalletApiError(describeGoogleError("creating stamp card", error));
  }
}

export function buildSaveToWalletUrl(
  credentials: ServiceAccountKey,
  objectId: string
): string {
  const claims = {
    iss: credentials.client_email,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(Date.now() / 1000),
    origins: [] as string[],
    payload: {
      loyaltyObjects: [{ id: objectId }],
    },
  };

  const token = jwt.sign(claims, credentials.private_key, {
    algorithm: "RS256",
  });

  return `https://pay.google.com/gp/v/save/${token}`;
}

export async function createOrGetCustomerCard(cardUuid: string): Promise<{
  saveUrl: string;
  created: boolean;
}> {
  if (!isValidCardUuid(cardUuid)) {
    throw new Error("Invalid card identifier.");
  }

  const env = getWalletEnv();
  const credentials = readServiceAccountKey(env.serviceAccountKeyPath);
  const client = await createAuthClient(credentials);

  await ensureLoyaltyClass(client, env.issuerId, env.logoUrl);
  const { objectId, created } = await ensureLoyaltyObject(
    client,
    env.issuerId,
    cardUuid
  );
  const saveUrl = buildSaveToWalletUrl(credentials, objectId);

  return { saveUrl, created };
}

function formatUtcTimestamp(ms: number): string {
  const iso = new Date(ms).toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

function parseLastVisitStampMs(lastVisit: string): number | null {
  const match = LAST_VISIT_STAMP_REGEX.exec(lastVisit.trim());
  if (!match) {
    return null;
  }
  const [, year, month, day, hour, minute, second] = match;
  const ms = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  );
  return Number.isFinite(ms) ? ms : null;
}

function assertValidCardId(issuerId: string, rawObjectId: string): string {
  const objectId = rawObjectId.trim();
  if (!isValidObjectIdForIssuer(issuerId, objectId)) {
    throw new WalletRequestError(
      "Invalid card ID. Only Demo Cafe stamp cards from this issuer are accepted.",
      400
    );
  }
  return objectId;
}

function parseSnapshot(
  issuerId: string,
  expectedObjectId: string,
  data: LoyaltyObjectResponse | undefined
): LoyaltyCardSnapshot {
  const expectedClassId = getClassId(issuerId);
  if (!data || data.id !== expectedObjectId || data.classId !== expectedClassId) {
    throw new WalletRequestError(
      "This card does not belong to the Demo Cafe stamp card class.",
      400
    );
  }

  const rawBalance = data.loyaltyPoints?.balance?.int;
  let stamps = 0;
  if (rawBalance !== undefined) {
    const parsed = Number.parseInt(String(rawBalance), 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new WalletRequestError(
        "Card stamp balance is invalid and cannot be updated.",
        500
      );
    }
    stamps = parsed;
  }

  const modules = Array.isArray(data.textModulesData) ? data.textModulesData : [];
  const lastVisitModule = modules.find(
    (item) => item.id === LAST_VISIT_MODULE_ID || item.header === "Last visit"
  );
  const lastVisit =
    typeof lastVisitModule?.body === "string" && lastVisitModule.body.trim()
      ? lastVisitModule.body.trim()
      : "Not yet stamped";

  return {
    objectId: expectedObjectId,
    stamps,
    lastVisit,
  };
}

async function fetchLoyaltyCard(
  client: Awaited<ReturnType<typeof createAuthClient>>,
  issuerId: string,
  objectId: string
): Promise<LoyaltyCardSnapshot> {
  const objectUrl = `${WALLET_BASE_URL}/loyaltyObject/${encodeURIComponent(objectId)}`;
  let responseData: LoyaltyObjectResponse | undefined;
  try {
    const response = await client.request<LoyaltyObjectResponse>({
      url: objectUrl,
      method: "GET",
    });
    responseData = response.data;
  } catch (error) {
    if (getHttpStatus(error) === 404) {
      throw new WalletRequestError("Stamp card not found.", 404);
    }
    throw new WalletApiError(describeGoogleError("reading stamp card", error));
  }
  return parseSnapshot(issuerId, objectId, responseData);
}

async function patchLoyaltyCard(
  client: Awaited<ReturnType<typeof createAuthClient>>,
  objectId: string,
  stamps: number,
  lastVisitBody: string
): Promise<void> {
  const objectUrl = `${WALLET_BASE_URL}/loyaltyObject/${encodeURIComponent(objectId)}`;
  try {
    await client.request({
      url: objectUrl,
      method: "PATCH",
      data: {
        loyaltyPoints: {
          label: "Stamps",
          balance: {
            int: stamps,
          },
        },
        textModulesData: [
          {
            id: LAST_VISIT_MODULE_ID,
            header: "Last visit",
            body: lastVisitBody,
          },
        ],
      },
    });
  } catch (error) {
    throw new WalletApiError(describeGoogleError("updating stamp card", error));
  }
}

async function withCardLock<T>(objectId: string, fn: () => Promise<T>): Promise<T> {
  const lockKey = objectId.toLowerCase();
  const locks = getCardLocks();
  if (locks.has(lockKey)) {
    throw new WalletRequestError(
      "This card is already being updated. Please wait a moment.",
      429
    );
  }
  locks.add(lockKey);
  try {
    return await fn();
  } finally {
    locks.delete(lockKey);
  }
}

export async function readCustomerCard(
  rawObjectId: string
): Promise<LoyaltyCardSnapshot> {
  const env = getWalletEnv();
  const objectId = assertValidCardId(env.issuerId, rawObjectId);
  const credentials = readServiceAccountKey(env.serviceAccountKeyPath);
  const client = await createAuthClient(credentials);
  return fetchLoyaltyCard(client, env.issuerId, objectId);
}

export async function addStampToCard(
  rawObjectId: string
): Promise<LoyaltyCardSnapshot> {
  const env = getWalletEnv();
  const objectId = assertValidCardId(env.issuerId, rawObjectId);

  return withCardLock(objectId, async () => {
    const cooldownKey = objectId.toLowerCase();
    const lastStampMap = getLastStampMap();
    const now = Date.now();

    const recentMs = lastStampMap.get(cooldownKey) ?? 0;
    if (recentMs > 0 && now - recentMs < STAMP_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((STAMP_COOLDOWN_MS - (now - recentMs)) / 1000);
      throw new WalletRequestError(
        `Already stamped recently. Please wait ${waitSeconds} second${waitSeconds === 1 ? "" : "s"} before stamping this card again.`,
        429
      );
    }

    const credentials = readServiceAccountKey(env.serviceAccountKeyPath);
    const client = await createAuthClient(credentials);
    const current = await fetchLoyaltyCard(client, env.issuerId, objectId);

    const persistedStampMs = parseLastVisitStampMs(current.lastVisit);
    if (persistedStampMs !== null && now - persistedStampMs < STAMP_COOLDOWN_MS) {
      lastStampMap.set(cooldownKey, persistedStampMs);
      const waitSeconds = Math.ceil(
        (STAMP_COOLDOWN_MS - (now - persistedStampMs)) / 1000
      );
      throw new WalletRequestError(
        `Already stamped recently. Please wait ${waitSeconds} second${waitSeconds === 1 ? "" : "s"} before stamping this card again.`,
        429
      );
    }

    if (current.stamps >= MAX_STAMPS) {
      throw new WalletRequestError(
        "This card already has 10 stamps. Redeem the free coffee instead.",
        409
      );
    }

    const nextStamps = current.stamps + 1;
    if (nextStamps > MAX_STAMPS) {
      throw new WalletRequestError("Cannot exceed 10 stamps.", 409);
    }

    const stampedAtMs = Date.now();
    const lastVisit = formatUtcTimestamp(stampedAtMs);
    await patchLoyaltyCard(client, objectId, nextStamps, lastVisit);
    lastStampMap.set(cooldownKey, stampedAtMs);

    return {
      objectId,
      stamps: nextStamps,
      lastVisit,
    };
  });
}

export async function redeemCustomerCard(
  rawObjectId: string
): Promise<LoyaltyCardSnapshot> {
  const env = getWalletEnv();
  const objectId = assertValidCardId(env.issuerId, rawObjectId);

  return withCardLock(objectId, async () => {
    const credentials = readServiceAccountKey(env.serviceAccountKeyPath);
    const client = await createAuthClient(credentials);
    const current = await fetchLoyaltyCard(client, env.issuerId, objectId);

    if (current.stamps < MAX_STAMPS) {
      throw new WalletRequestError(
        `Cannot redeem yet. This card has ${current.stamps} of ${MAX_STAMPS} stamps.`,
        400
      );
    }

    const redeemedAt = `Redeemed ${formatUtcTimestamp(Date.now())}`;
    await patchLoyaltyCard(client, objectId, 0, redeemedAt);

    return {
      objectId,
      stamps: 0,
      lastVisit: redeemedAt,
    };
  });
}
