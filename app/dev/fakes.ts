// In-memory stand-ins for DynamoDB, S3 and SSM, used by `npm run dev` and the tests.
// They replace only the clients' send() methods, so the real server code runs unchanged.
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

process.env.AWS_REGION ??= "ap-southeast-2";
process.env.SITE_BUCKET ??= "fake-bucket";
process.env.JWT_SECRET_PARAM ??= "/fake/jwt-secret";

export interface FakeObject {
  body: Buffer;
  contentType?: string;
  contentDisposition?: string;
  lastModified: Date;
}

export const objects = new Map<string, FakeObject>();
export const tables = new Map<string, Map<string, Record<string, any>>>();

const table = (name: string) => {
  if (!tables.has(name)) tables.set(name, new Map());
  return tables.get(name)!;
};
const keyOf = (name: string, key: Record<string, any>) =>
  /users/i.test(name) ? String(key.email) : `${key.PK}|${key.SK}`;
// Mimics DynamoDB returning copies, so code can't accidentally rely on shared references.
const clone = <T>(v: T): T => structuredClone(v);

const conditionFailed = () =>
  Object.assign(new Error("The conditional request failed"), { name: "ConditionalCheckFailedException" });

/** Supports the "attribute_exists(...)" condition the server uses to change only existing records. */
function assertExists(input: any, exists: boolean) {
  if (/attribute_exists/.test(input.ConditionExpression ?? "") && !exists) throw conditionFailed();
}

(DynamoDBDocumentClient.prototype as any).send = async (cmd: any) => {
  const input = cmd.input;
  const t = table(input.TableName);
  switch (cmd.constructor.name) {
    case "GetCommand":
      return { Item: clone(t.get(keyOf(input.TableName, input.Key))) };
    case "PutCommand": {
      const key = keyOf(input.TableName, input.Item);
      // Supports the "attribute_not_exists(...)" condition the server uses to create records once.
      if (/attribute_not_exists/.test(input.ConditionExpression ?? "") && t.has(key)) {
        throw conditionFailed();
      }
      t.set(key, clone(input.Item));
      return {};
    }
    case "UpdateCommand": {
      // Supports the "ADD <attr> :v SET <attr> = :v, ..." subset that the server uses.
      const key = keyOf(input.TableName, input.Key);
      assertExists(input, t.has(key));
      const item = t.get(key) ?? { ...input.Key };
      const values = input.ExpressionAttributeValues ?? {};
      const names = input.ExpressionAttributeNames ?? {};
      const add = /ADD\s+(.+?)(?=\s+SET\b|$)/.exec(input.UpdateExpression)?.[1] ?? "";
      const set = /SET\s+(.+?)(?=\s+ADD\b|$)/.exec(input.UpdateExpression)?.[1] ?? "";
      for (const [attr, v] of add.split(",").filter(Boolean).map((p: string) => p.trim().split(/\s+/))) {
        item[attr] = Number(item[attr] ?? 0) + values[v];
      }
      for (const [attr, v] of set.split(",").filter(Boolean).map((p: string) => p.split("=").map((x) => x.trim()))) {
        item[names[attr] ?? attr] = values[v];
      }
      t.set(key, item);
      return input.ReturnValues === "ALL_NEW" ? { Attributes: clone(item) } : {};
    }
    case "DeleteCommand": {
      const key = keyOf(input.TableName, input.Key);
      assertExists(input, t.has(key));
      t.delete(key);
      return {};
    }
    case "ScanCommand":
      return { Items: [...t.values()].map(clone) };
    case "QueryCommand": {
      const { ":pk": pk, ":sk": sk } = input.ExpressionAttributeValues;
      const Items = [...t.values()]
        .filter((i) => i.PK === pk && String(i.SK).startsWith(sk))
        .sort((a, b) => String(a.SK).localeCompare(String(b.SK)))
        .map(clone);
      return { Items };
    }
  }
  throw new Error(`Fake DynamoDB: unsupported ${cmd.constructor.name}`);
};

(S3Client.prototype as any).send = async (cmd: any) => {
  const input = cmd.input;
  switch (cmd.constructor.name) {
    case "PutObjectCommand":
      objects.set(input.Key, {
        body: Buffer.from(input.Body),
        contentType: input.ContentType,
        lastModified: new Date(),
      });
      return {};
    case "ListObjectsV2Command":
      return {
        Contents: [...objects.entries()]
          .filter(([k]) => k.startsWith(input.Prefix ?? ""))
          .map(([Key, o]) => ({ Key, Size: o.body.length, LastModified: o.lastModified })),
      };
    case "DeleteObjectCommand":
      objects.delete(input.Key);
      return {};
    case "DeleteObjectsCommand":
      for (const o of input.Delete.Objects) objects.delete(o.Key);
      return {};
  }
  throw new Error(`Fake S3: unsupported ${cmd.constructor.name}`);
};

(SSMClient.prototype as any).send = async () => ({ Parameter: { Value: "local-development-only-secret" } });

export function addUser(email: string, passwordHash: string, role?: "admin" | "editor") {
  table("LambdaHostUsers").set(email, { email, passwordHash, ...(role && { role }) });
}

export function resetFakes() {
  objects.clear();
  tables.clear();
}

/** Removes the website and its files but keeps the users. */
export function resetContent() {
  objects.clear();
  for (const [name, t] of tables) if (!/users/i.test(name)) t.clear();
}
