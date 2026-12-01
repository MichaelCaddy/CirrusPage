// User management for administrators: everyone in the users table edits the same website, and
// administrators can also add, change and remove logins. The table holds a handful of items, so
// listing it with a Scan costs next to nothing.
import { DeleteCommand, PutCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { UserRole, UserSummary } from "../shared/types";
import { hashPassword, normalizeEmail, roleOf, type SignedInUser } from "./auth";
import { db, env } from "./aws";
import { HttpError, str } from "./validate";

export const MIN_PASSWORD_LENGTH = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: UserRole[] = ["admin", "editor"];

const summary = (item: Record<string, any>): UserSummary => ({
  email: item.email,
  role: roleOf(item),
  disabled: item.disabled === true,
  createdAt: item.createdAt,
});

const isConditionFailure = (err: unknown) => (err as Error).name === "ConditionalCheckFailedException";
const noSuchUser = () => new HttpError(404, "No such user");

function readRole(v: unknown): UserRole {
  if (!ROLES.includes(v as UserRole)) throw new HttpError(400, "Role must be admin or editor");
  return v as UserRole;
}

function readPassword(v: unknown): string {
  const password = str(v, 1024);
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Passwords must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return password;
}

export async function listUsers(): Promise<UserSummary[]> {
  const users: UserSummary[] = [];
  let ExclusiveStartKey: Record<string, any> | undefined;
  do {
    const res = await db.send(new ScanCommand({ TableName: env.usersTable, ExclusiveStartKey }));
    users.push(...(res.Items ?? []).map(summary));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return users.sort((a, b) => a.email.localeCompare(b.email));
}

export async function createUser(body: any): Promise<UserSummary> {
  const email = normalizeEmail(str(body?.email, 254));
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Enter a valid email address");
  const item = {
    email,
    passwordHash: await hashPassword(readPassword(body?.password)),
    role: readRole(body?.role ?? "editor"),
    createdAt: new Date().toISOString(),
  };
  try {
    await db.send(new PutCommand({ TableName: env.usersTable, Item: item, ConditionExpression: "attribute_not_exists(email)" }));
  } catch (err) {
    if (isConditionFailure(err)) throw new HttpError(409, `${email} already has a login`);
    throw err;
  }
  return summary(item);
}

/**
 * Changes another user's role, password or access. A new password, disabling the account or
 * signOut: true also signs them out everywhere. Administrators can't change their own account
 * here, which also guarantees at least one administrator (the caller) always remains.
 */
export async function updateUser(me: SignedInUser, target: string, body: any): Promise<UserSummary> {
  const email = guardTarget(me, target);
  const set: string[] = [];
  const values: Record<string, unknown> = {};
  if (body?.role !== undefined) {
    set.push("#role = :role");
    values[":role"] = readRole(body.role);
  }
  if (body?.disabled !== undefined) {
    if (typeof body.disabled !== "boolean") throw new HttpError(400, "disabled must be true or false");
    set.push("disabled = :disabled");
    values[":disabled"] = body.disabled;
  }
  if (body?.password !== undefined) {
    set.push("passwordHash = :hash");
    values[":hash"] = await hashPassword(readPassword(body.password));
  }
  const signOut = body?.signOut === true || body?.disabled === true || body?.password !== undefined;
  if (!set.length && !signOut) throw new HttpError(400, "Nothing to change");
  if (signOut) values[":one"] = 1;

  const expression = [set.length ? `SET ${set.join(", ")}` : "", signOut ? "ADD tokenVersion :one" : ""];
  try {
    const res = await db.send(
      new UpdateCommand({
        TableName: env.usersTable,
        Key: { email },
        UpdateExpression: expression.filter(Boolean).join(" "),
        // "role" is a DynamoDB reserved word.
        ExpressionAttributeNames: set.some((s) => s.startsWith("#role")) ? { "#role": "role" } : undefined,
        ExpressionAttributeValues: values,
        ConditionExpression: "attribute_exists(email)",
        ReturnValues: "ALL_NEW",
      })
    );
    return summary(res.Attributes!);
  } catch (err) {
    if (isConditionFailure(err)) throw noSuchUser();
    throw err;
  }
}

/** Deleting a login takes effect at once: its tokens stop working because the user is gone. */
export async function deleteUser(me: SignedInUser, target: string): Promise<void> {
  const email = guardTarget(me, target);
  try {
    await db.send(new DeleteCommand({ TableName: env.usersTable, Key: { email }, ConditionExpression: "attribute_exists(email)" }));
  } catch (err) {
    if (isConditionFailure(err)) throw noSuchUser();
    throw err;
  }
}

function guardTarget(me: SignedInUser, target: string): string {
  const email = normalizeEmail(target);
  if (email === me.email) throw new HttpError(400, "You can't change your own account. Ask another administrator.");
  return email;
}
