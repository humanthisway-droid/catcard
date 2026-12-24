import fs from "node:fs";
import path from "node:path";

export interface WalletEnv {
  issuerId: string;
  serviceAccountKeyPath: string;
  logoUrl: string;
}

export interface StaffEnv {
  staffPin: string;
  sessionSecret: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function isInsideDirectory(candidatePath: string, parentDir: string): boolean {
  const relative = path.relative(parentDir, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function getWalletEnv(): WalletEnv {
  const issuerId = process.env.ISSUER_ID?.trim() ?? "";
  if (!issuerId) {
    throw new ConfigError("Missing ISSUER_ID in .env.local.");
  }
  if (!/^\d+$/.test(issuerId)) {
    throw new ConfigError("ISSUER_ID in .env.local must contain only digits.");
  }

  const rawKeyPath = process.env.SERVICE_ACCOUNT_KEY_PATH?.trim() ?? "";
  if (!rawKeyPath) {
    throw new ConfigError("Missing SERVICE_ACCOUNT_KEY_PATH in .env.local.");
  }
  const resolvedKeyPath = path.resolve(rawKeyPath);
  const projectRoot = path.resolve(process.cwd());
  if (isInsideDirectory(resolvedKeyPath, projectRoot)) {
    throw new ConfigError(
      "SERVICE_ACCOUNT_KEY_PATH must point to a file outside the project folder."
    );
  }
  if (!fs.existsSync(resolvedKeyPath)) {
    throw new ConfigError(
      "The file specified by SERVICE_ACCOUNT_KEY_PATH could not be found."
    );
  }

  const logoUrl = process.env.LOGO_URL?.trim() ?? "";
  if (!logoUrl) {
    throw new ConfigError("Missing LOGO_URL in .env.local.");
  }
  let parsedLogo: URL;
  try {
    parsedLogo = new URL(logoUrl);
  } catch {
    throw new ConfigError("LOGO_URL in .env.local must be a valid URL.");
  }
  if (parsedLogo.protocol !== "https:") {
    throw new ConfigError("LOGO_URL in .env.local must start with https://.");
  }

  return {
    issuerId,
    serviceAccountKeyPath: resolvedKeyPath,
    logoUrl: parsedLogo.toString(),
  };
}

export function getStaffEnv(): StaffEnv {
  const staffPin = process.env.STAFF_PIN?.trim() ?? "";
  if (!staffPin) {
    throw new ConfigError("Missing STAFF_PIN in .env.local.");
  }

  const sessionSecret = process.env.SESSION_SECRET?.trim() ?? "";
  if (!sessionSecret) {
    throw new ConfigError("Missing SESSION_SECRET in .env.local.");
  }
  if (sessionSecret.length < 16) {
    throw new ConfigError("SESSION_SECRET in .env.local must be at least 16 characters long.");
  }

  return { staffPin, sessionSecret };
}
