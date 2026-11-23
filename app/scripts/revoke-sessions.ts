// Usage: npm run revoke-sessions -- <email> [--disable | --enable]
// Signs the user out everywhere by bumping their tokenVersion, so every token issued before stops
// working on its next request. --disable also blocks new sign-ins until --enable is run.
// Run it after a password reset or when an account may be compromised.
// Uses your AWS credentials; set USERS_TABLE if the table isn't named LambdaHostUsers.
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { normalizeEmail } from "../server/auth";
import { db, env } from "../server/aws";

const [emailArg, flag] = process.argv.slice(2);
if (!emailArg || (flag && flag !== "--disable" && flag !== "--enable")) {
  console.error("Usage: npm run revoke-sessions -- <email> [--disable | --enable]");
  process.exit(1);
}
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
    console.error(`No user ${email}`);
    process.exit(1);
  }
  throw err;
}
console.log(`Signed ${email} out of all sessions${flag === "--disable" ? " and disabled the account" : flag === "--enable" ? " and re-enabled the account" : ""}`);
