import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import type { UserRole } from "../shared/types";
import { db, env, ssm } from "./aws";

// ---------- passwords: scrypt$<saltHex>$<hashHex> ----------
const KEY_LEN = 64;

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, KEY_LEN, (err, key) => (err ? reject(err) : resolve(key)))
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${(await derive(password, salt)).toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await derive(password, Buffer.from(saltHex, "hex"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---------- tokens: HS256 JWT, signing key in SSM Parameter Store (free standard tier) ----------
let cachedSecret: string | undefined;

async function getSecret(): Promise<string> {
  if (cachedSecret) return cachedSecret;
  const res = await ssm.send(new GetParameterCommand({ Name: env.jwtParam, WithDecryption: true }));
  cachedSecret = res.Parameter!.Value!;
  return cachedSecret;
}

const b64 = (v: object | Buffer) =>
  Buffer.from(v instanceof Buffer ? v : JSON.stringify(v)).toString("base64url");

const TOKEN_TTL_SECONDS = 8 * 3600;

// Bumping a user's tokenVersion (scripts/revoke-sessions.ts or the Users page) invalidates every
// token issued before.
const tokenVersion = (user: Record<string, any>) => Number(user.tokenVersion ?? 0);

/** Users stored without a role predate roles, or were made with create-user, so they are administrators. */
export const roleOf = (user: Record<string, any>): UserRole => (user.role === "editor" ? "editor" : "admin");

export interface SignedInUser {
  email: string;
  role: UserRole;
}

export const getUser = async (email: string) =>
  (await db.send(new GetCommand({ TableName: env.usersTable, Key: { email } }))).Item;

async function signToken(sub: string, ver: number): Promise<string> {
  const header = b64({ alg: "HS256", typ: "JWT" });
  const payload = b64({ sub, ver, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS });
  const sig = createHmac("sha256", await getSecret()).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64(sig)}`;
}

/**
 * Returns the signed-in user, or null if the token is missing, forged or expired, or the
 * user has since been deleted, disabled or had their sessions revoked. The user lookup is one
 * DynamoDB read per request, which costs next to nothing and makes revocation immediate.
 */
export async function verifyToken(token: string): Promise<SignedInUser | null> {
  const [header, payload, sig] = token.split(".");
  if (!header || !payload || !sig) return null;
  const expected = createHmac("sha256", await getSecret()).update(`${header}.${payload}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { sub: string; ver?: number; exp: number };
  if (!(data.exp > Date.now() / 1000)) return null;
  const user = await getUser(data.sub);
  if (!user || user.disabled === true || tokenVersion(user) !== (data.ver ?? 0)) return null;
  return { email: data.sub, role: roleOf(user) };
}

// Compared against when the user doesn't exist, so response time doesn't reveal valid emails.
const DUMMY_HASH = `scrypt$${"00".repeat(16)}$${"00".repeat(KEY_LEN)}`;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Returns a session token and the normalised email, or null when the credentials are wrong. */
export async function login(emailInput: string, password: string) {
  const email = normalizeEmail(emailInput);
  const Item = await getUser(email);
  const ok = await verifyPassword(password, Item?.passwordHash ?? DUMMY_HASH);
  // A disabled account gets the same answer as a wrong password, so its state isn't revealed.
  if (!Item || !ok || Item.disabled === true) return null;
  return { token: await signToken(email, tokenVersion(Item)), email, role: roleOf(Item) };
}
