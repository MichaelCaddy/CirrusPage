import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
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

async function signToken(sub: string): Promise<string> {
  const header = b64({ alg: "HS256", typ: "JWT" });
  const payload = b64({ sub, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS });
  const sig = createHmac("sha256", await getSecret()).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64(sig)}`;
}

/** Returns the signed-in user's email, or null if the token is missing, forged or expired. */
export async function verifyToken(token: string): Promise<string | null> {
  const [header, payload, sig] = token.split(".");
  if (!header || !payload || !sig) return null;
  const expected = createHmac("sha256", await getSecret()).update(`${header}.${payload}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { sub: string; exp: number };
  return data.exp > Date.now() / 1000 ? data.sub : null;
}

// Compared against when the user doesn't exist, so response time doesn't reveal valid emails.
const DUMMY_HASH = `scrypt$${"00".repeat(16)}$${"00".repeat(KEY_LEN)}`;

/** Returns a session token and the normalised email, or null when the credentials are wrong. */
export async function login(emailInput: string, password: string) {
  const email = emailInput.trim().toLowerCase();
  const { Item } = await db.send(new GetCommand({ TableName: env.usersTable, Key: { email } }));
  const ok = await verifyPassword(password, Item?.passwordHash ?? DUMMY_HASH);
  if (!Item || !ok) return null;
  return { token: await signToken(email), email };
}
