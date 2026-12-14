// In-memory stand-ins for DynamoDB, S3, SSM, ACM and CloudFront, used by `npm run dev` and the tests.
// They replace only the clients' send() methods, so the real server code runs unchanged.
import { ACMClient } from "@aws-sdk/client-acm";
import { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

process.env.AWS_REGION ??= "ap-southeast-2";
process.env.SITE_BUCKET ??= "fake-bucket";
process.env.JWT_SECRET_PARAM ??= "/fake/jwt-secret";
process.env.DISTRIBUTION_ID_PARAM ??= "/fake/distribution-id";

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
      // Supports the "attribute_not_exists(...)" condition the server uses to create records once:
      // on a key attribute it means "no such record", on any other "the record lacks it".
      const attr = /attribute_not_exists\((\w+)\)/.exec(input.ConditionExpression ?? "")?.[1];
      if (attr && (["PK", "SK", "email"].includes(attr) ? t.has(key) : t.get(key)?.[attr] !== undefined)) {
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

(SSMClient.prototype as any).send = async (cmd: any) =>
  cmd.input.Name === process.env.DISTRIBUTION_ID_PARAM
    ? { Parameter: { Value: distribution.id } }
    : { Parameter: { Value: "local-development-only-secret" } };

const awsError = (name: string, message = name) => Object.assign(new Error(message), { name });

// ---------- ACM ----------
export interface FakeCertificate {
  names: string[];
  status: string; // PENDING_VALIDATION, ISSUED, FAILED, VALIDATION_TIMED_OUT…
  failureReason?: string;
  tags: { Key: string; Value: string }[];
  requestedAt: number;
}

export const certificates = new Map<string, FakeCertificate>();
/** Certificates CloudFront is still letting go of, which ACM refuses to delete. */
export const heldCertificates = new Set<string>();
/**
 * Pretend timings. During `npm run dev` a certificate issues itself 20 seconds after it is
 * requested and CloudFront takes 15 seconds to deploy; the tests turn both off and act directly.
 */
export const fakeTimings = { issueAfterMs: 20_000, deployAfterMs: 15_000 };

const certificate = (arn: string) => {
  const c = certificates.get(arn);
  if (!c) throw awsError("ResourceNotFoundException");
  if (c.status === "PENDING_VALIDATION" && Date.now() - c.requestedAt >= fakeTimings.issueAfterMs) c.status = "ISSUED";
  return c;
};

let certificateCount = 0;

(ACMClient.prototype as any).send = async (cmd: any) => {
  const input = cmd.input;
  switch (cmd.constructor.name) {
    case "RequestCertificateCommand": {
      const arn = `arn:aws:acm:us-east-1:123456789012:certificate/fake-${++certificateCount}`;
      const names = [...new Set([input.DomainName, ...(input.SubjectAlternativeNames ?? [])])];
      certificates.set(arn, { names, status: "PENDING_VALIDATION", tags: input.Tags ?? [], requestedAt: Date.now() });
      return { CertificateArn: arn };
    }
    case "DescribeCertificateCommand": {
      const c = certificate(input.CertificateArn);
      return {
        Certificate: {
          CertificateArn: input.CertificateArn,
          DomainName: c.names[0],
          Status: c.status,
          FailureReason: c.failureReason,
          DomainValidationOptions: c.names.map((name) => ({
            DomainName: name,
            ValidationStatus: c.status === "ISSUED" ? "SUCCESS" : "PENDING_VALIDATION",
            ResourceRecord: { Name: `_fake${name.length}.${name.replace(/^www\./, "")}.`, Type: "CNAME", Value: `_fake.acm-validations.aws.` },
          })),
        },
      };
    }
    case "DeleteCertificateCommand": {
      certificate(input.CertificateArn);
      const attached = distribution.config.ViewerCertificate?.ACMCertificateArn === input.CertificateArn;
      if (attached || heldCertificates.has(input.CertificateArn)) throw awsError("ResourceInUseException");
      certificates.delete(input.CertificateArn);
      return {};
    }
  }
  throw new Error(`Fake ACM: unsupported ${cmd.constructor.name}`);
};

// ---------- CloudFront ----------
const newDistribution = () => ({
  id: "EFAKEDISTRIBUTION",
  domainName: "d111111abcdef8.cloudfront.net",
  etag: 1,
  deployedAt: 0,
  config: {
    Comment: "LambdaHost local",
    Enabled: true,
    Aliases: { Quantity: 0, Items: [] as string[] },
    ViewerCertificate: { CloudFrontDefaultCertificate: true } as Record<string, any>,
  } as Record<string, any>,
});

export const distribution = newDistribution();
/** Hostnames that pretend to be in use on another distribution. */
export const takenHostnames = new Set<string>();

(CloudFrontClient.prototype as any).send = async (cmd: any) => {
  const input = cmd.input;
  if (input.Id !== distribution.id) throw awsError("NoSuchDistribution");
  switch (cmd.constructor.name) {
    case "GetDistributionCommand":
      return {
        ETag: `E${distribution.etag}`,
        Distribution: {
          Id: distribution.id,
          DomainName: distribution.domainName,
          Status: Date.now() >= distribution.deployedAt ? "Deployed" : "InProgress",
          DistributionConfig: clone(distribution.config),
        },
      };
    case "UpdateDistributionCommand": {
      if (input.IfMatch !== `E${distribution.etag}`) throw awsError("PreconditionFailed");
      const config = input.DistributionConfig;
      const aliases: string[] = config.Aliases?.Items ?? [];
      if (aliases.some((a) => takenHostnames.has(a))) throw awsError("CNAMEAlreadyExists");
      const arn = config.ViewerCertificate?.ACMCertificateArn;
      if (aliases.length && !arn) throw awsError("InvalidViewerCertificate");
      if (arn) {
        const c = certificates.get(arn);
        if (!c || c.status !== "ISSUED" || !aliases.every((a) => c.names.includes(a))) throw awsError("InvalidViewerCertificate");
      }
      distribution.config = clone(config);
      distribution.etag++;
      distribution.deployedAt = Date.now() + fakeTimings.deployAfterMs;
      return {};
    }
  }
  throw new Error(`Fake CloudFront: unsupported ${cmd.constructor.name}`);
};

export function addUser(email: string, passwordHash: string, role?: "admin" | "editor") {
  table("LambdaHostUsers").set(email, { email, passwordHash, ...(role && { role }) });
}

export function resetFakes() {
  objects.clear();
  tables.clear();
  resetDomainFakes();
}

function resetDomainFakes() {
  certificates.clear();
  heldCertificates.clear();
  takenHostnames.clear();
  Object.assign(distribution, newDistribution());
}

/** Removes the website and its files but keeps the users. */
export function resetContent() {
  objects.clear();
  for (const [name, t] of tables) if (!/users/i.test(name)) t.clear();
  resetDomainFakes();
}
