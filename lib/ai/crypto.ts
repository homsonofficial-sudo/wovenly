import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM encryption for user BYOK keys at rest.
 *
 * Format: v1:<iv base64>:<auth tag base64>:<ciphertext base64>
 * The encryption key comes from the server-only BYOK_ENCRYPTION_KEY env
 * var (base64-encoded 32 bytes; generate with `openssl rand -base64 32`).
 * Rotating it invalidates previously saved user keys (they would need to
 * re-enter them) — decrypt failures surface as a clear error, never a
 * silent fallback. Server-only: never import this from client code.
 */

export class ByokCryptoError extends Error {}

function loadKey(env: Record<string, string | undefined>): Buffer {
  const raw = env.BYOK_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new ByokCryptoError(
      "BYOK is not configured on the server (BYOK_ENCRYPTION_KEY is missing).",
    );
  }
  let key: Buffer;
  try {
    key = Buffer.from(raw, "base64");
  } catch {
    throw new ByokCryptoError("BYOK_ENCRYPTION_KEY is not valid base64.");
  }
  if (key.length !== 32) {
    throw new ByokCryptoError(
      "BYOK_ENCRYPTION_KEY must decode to exactly 32 bytes (openssl rand -base64 32).",
    );
  }
  return key;
}

export function isByokConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    loadKey(env);
    return true;
  } catch {
    return false;
  }
}

export function encryptUserKey(
  plaintext: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const key = loadKey(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

export function decryptUserKey(
  stored: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const key = loadKey(env);
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new ByokCryptoError("Saved key has an unrecognised format.");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivB64, "base64"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new ByokCryptoError(
      "Your saved API key couldn't be decrypted (the server encryption key may have changed). Please re-enter it in Settings.",
    );
  }
}
