// Usage: npm run revoke-sessions -- <instance> <email> [--disable | --enable]
// Signs the user out everywhere by bumping their tokenVersion, so every token issued before stops
// working on its next request. --disable also blocks new sign-ins until --enable is run.
// Run it after a password reset or when an account may be compromised.
// Uses your AWS credentials.
import { loadInstance, useInstance } from "./instance";

const USAGE = "npm run revoke-sessions -- <instance> <email> [--disable | --enable]";
const [name, emailArg, flag] = process.argv.slice(2);
const instance = loadInstance(name, USAGE);
if (!emailArg || (flag && flag !== "--disable" && flag !== "--enable")) {
  console.error(`Usage: ${USAGE}`);
  process.exit(1);
}

useInstance(instance);
const { UpdateCommand } = await import("@aws-sdk/lib-dynamodb");
const { normalizeEmail } = await import("../server/auth");
const { db, env } = await import("../server/aws");
const email = normalizeEmail(emailArg);

const set = flag ? " SET disabled = :disabled" : "";
try {
  await db.send(
    new UpdateCommand({
      TableName: env.usersTable,
      Key: { email },
      UpdateExpression: `ADD tokenVersion :one${set}`,
      ExpressionAttributeValues: { ":one": 1, ...(flag ? { ":disabled": flag === "--disable" } : {}) },
      ConditionExpression: "attribute_exists(email)",
    })
  );
} catch (err) {
  if ((err as Error).name === "ConditionalCheckFailedException") {
    console.error(`No user ${email} on ${instance.name}`);
    process.exit(1);
  }
  throw err;
}
console.log(`Signed ${email} out of all sessions${flag === "--disable" ? " and disabled the account" : flag === "--enable" ? " and re-enabled the account" : ""}`);
