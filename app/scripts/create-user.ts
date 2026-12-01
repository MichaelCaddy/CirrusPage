// Usage: npm run create-user -- <instance> <email> <password>
// Adds an administrator login to one instance. Every user of an instance edits its one website, and
// administrators can add further users on the admin app's Users page.
// Uses your AWS credentials.
import { loadInstance, useInstance } from "./instance";

const USAGE = "npm run create-user -- <instance> <email> <password>";
const [name, email, password] = process.argv.slice(2);
const instance = loadInstance(name, USAGE);
if (!email || !password) {
  console.error(`Usage: ${USAGE}`);
  process.exit(1);
}
if (password.length < 12) {
  console.error("Password must be at least 12 characters");
  process.exit(1);
}

useInstance(instance);
const { PutCommand } = await import("@aws-sdk/lib-dynamodb");
const { hashPassword, normalizeEmail } = await import("../server/auth");
const { db, env } = await import("../server/aws");

try {
  await db.send(
    new PutCommand({
      TableName: env.usersTable,
      Item: {
        email: normalizeEmail(email),
        passwordHash: await hashPassword(password),
        role: "admin",
        createdAt: new Date().toISOString(),
      },
      ConditionExpression: "attribute_not_exists(email)",
    })
  );
} catch (err) {
  if ((err as Error).name === "ConditionalCheckFailedException") {
    console.error(`${email} already has a login on ${instance.name}`);
    process.exit(1);
  }
  if ((err as Error).name === "ResourceNotFoundException") {
    console.error(`No users table for ${instance.name} in ${instance.region}. Has it been deployed?`);
    process.exit(1);
  }
  throw err;
}
console.log(`Created administrator ${email} on ${instance.name}`);
