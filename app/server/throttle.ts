// Slows password guessing without paid services such as AWS WAF. Failed sign-ins are counted per
// email and per source IP in fixed 15-minute windows; once a limit is reached, sign-in is refused
// until the window ends. Counters live in the content table and DynamoDB TTL deletes them.
import { DeleteCommand, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { db, env } from "./aws";
import { HttpError } from "./validate";

const WINDOW_SECONDS = 15 * 60;
/** Low enough to stop guessing one account, high enough that a mistyped password is no problem. */
const MAX_FAILURES_PER_EMAIL = 5;
/** Higher than the email limit because several people can share an office or mobile network IP. */
const MAX_FAILURES_PER_IP = 20;

interface Counter {
  PK: string;
  limit: number;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);
const windowIndex = () => Math.floor(nowSeconds() / WINDOW_SECONDS);

function counters(email: string, sourceIp?: string): Counter[] {
  const list: Counter[] = [{ PK: `LOGINFAIL#email#${email}`, limit: MAX_FAILURES_PER_EMAIL }];
  if (sourceIp) list.push({ PK: `LOGINFAIL#ip#${sourceIp}`, limit: MAX_FAILURES_PER_IP });
  return list;
}

/** Throws 429 when this email or IP has failed too often in the current window. */
export async function assertLoginAllowed(email: string, sourceIp?: string): Promise<void> {
  const SK = String(windowIndex());
  const results = await Promise.all(
    counters(email, sourceIp).map(async (c) => {
      const { Item } = await db.send(new GetCommand({ TableName: env.contentTable, Key: { PK: c.PK, SK } }));
      return Number(Item?.failures ?? 0) >= c.limit;
    })
  );
  if (results.some(Boolean)) {
    const minutes = Math.ceil(((windowIndex() + 1) * WINDOW_SECONDS - nowSeconds()) / 60);
    throw new HttpError(429, `Too many sign-in attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`);
  }
}

/** Atomically counts a failed sign-in, so parallel guesses can't slip past the limit. */
export async function recordLoginFailure(email: string, sourceIp?: string): Promise<void> {
  const index = windowIndex();
  await Promise.all(
    counters(email, sourceIp).map((c) =>
      db.send(
        new UpdateCommand({
          TableName: env.contentTable,
          Key: { PK: c.PK, SK: String(index) },
          UpdateExpression: "ADD failures :one SET expiresAt = :expires",
          ExpressionAttributeValues: { ":one": 1, ":expires": (index + 1) * WINDOW_SECONDS + 60 },
        })
      )
    )
  );
}

/** A successful sign-in clears the email's count. The IP count stays, so one valid account can't reset it. */
export async function clearLoginFailures(email: string): Promise<void> {
  const [c] = counters(email);
  await db.send(new DeleteCommand({ TableName: env.contentTable, Key: { PK: c.PK, SK: String(windowIndex()) } }));
}
