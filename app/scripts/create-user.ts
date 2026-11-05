// Usage: npm run create-user -- <email> <password>
// Uses your AWS credentials; set USERS_TABLE if the table isn't named LambdaHostUsers.
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { hashPassword } from "../server/auth";
import { db, env } from "../server/aws";

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error("Usage: npm run create-user -- <email> <password>");
  process.exit(1);
}
if (password.length < 12) {
  console.error("Password must be at least 12 characters");
  process.exit(1);
}

await db.send(
  new PutCommand({
    TableName: env.usersTable,
    Item: { email: email.trim().toLowerCase(), passwordHash: await hashPassword(password) },
    ConditionExpression: "attribute_not_exists(email)",
  })
);
console.log(`Created user ${email}`);
