// Usage: npm run deploy -- <instance>
// Builds the app and creates or updates one instance as the stack cirruspage-<instance>.
// Optional settings such as a custom domain come from instances/<instance>.json (see instance.ts).
// Uses your AWS credentials and needs the AWS SAM CLI.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { CloudFrontClient, GetDistributionCommand } from "@aws-sdk/client-cloudfront";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { loadInstance, ROOT } from "./instance";

const instance = loadInstance(process.argv[2], "npm run deploy -- <instance>");
const { config } = instance;

// The script starts npm and sam directly, which Windows can't do outside a shell.
if (process.platform === "win32") {
  console.error("Deploy from Linux, macOS, WSL or the dev container: this script doesn't run in the Windows command prompt or PowerShell.");
  process.exit(1);
}

// Checked before anything is created in AWS, so a missing tool doesn't leave a half-done first deploy.
if (spawnSync("sam", ["--version"], { stdio: "ignore" }).error) {
  console.error(
    "The AWS SAM CLI isn't installed, and deploying needs it.\n" +
    "The dev container installs it when it's built. Otherwise see\n" +
    "https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html"
  );
  process.exit(1);
}

if (config.domainName && !config.certificateArn) {
  console.error(`${instance.configFile} sets domainName but not certificateArn (an ACM certificate in us-east-1).`);
  process.exit(1);
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Each instance has its own token signing key, created on first deploy and kept afterwards.
const ssm = new SSMClient({ region: instance.region });
try {
  await ssm.send(new GetParameterCommand({ Name: instance.jwtParam }));
} catch (err) {
  if ((err as Error).name !== "ParameterNotFound") throw err;
  await ssm.send(
    new PutParameterCommand({ Name: instance.jwtParam, Type: "SecureString", Value: randomBytes(48).toString("base64") })
  );
  console.log(`Created the signing key ${instance.jwtParam}`);
}

/**
 * The domain added on the admin app's Domain page, once it is connected to CloudFront. The
 * distribution is part of the stack, so CloudFormation would take the domain off it again unless
 * the stack is told about it.
 */
async function portalDomain(): Promise<{ names: string[]; certificateArn: string } | null> {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: instance.region }));
  let record: Record<string, any> | undefined;
  try {
    ({ Item: record } = await db.send(new GetCommand({ TableName: instance.contentTable, Key: { PK: "SITE", SK: "DOMAIN" } })));
  } catch (err) {
    if ((err as Error).name === "ResourceNotFoundException") return null; // first deploy
    throw err;
  }
  if (!record?.names?.length || !record.certificateArn) return null;

  const { Parameter } = await ssm.send(new GetParameterCommand({ Name: instance.distributionParam }));
  const cloudfront = new CloudFrontClient({ region: "us-east-1" });
  const { Distribution } = await cloudfront.send(new GetDistributionCommand({ Id: Parameter!.Value! }));
  const config = Distribution?.DistributionConfig;
  const aliases = config?.Aliases?.Items ?? [];
  const connected =
    config?.ViewerCertificate?.ACMCertificateArn === record.certificateArn &&
    record.names.every((n: string) => aliases.includes(n));
  // Not connected yet: the admin app connects it when its certificate is issued.
  return connected ? { names: record.names, certificateArn: record.certificateArn } : null;
}

const fromPortal = await portalDomain();
if (fromPortal && config.domainName) {
  console.error(
    `${instance.configFile} sets domainName, but ${fromPortal.names.join(", ")} was added on the admin app's Domain page.\n` +
    "Use one or the other: remove domainName and certificateArn from the file, or remove the domain in the admin app."
  );
  process.exit(1);
}
if (fromPortal) console.log(`Keeping the domain set in the admin app: ${fromPortal.names.join(", ")}`);

// Every parameter is passed, even when blank: sam deploy would otherwise keep the previous value,
// so removing the domain from the config file would leave it on the stack.
const parameters = {
  InstanceName: instance.name,
  DomainName: fromPortal?.names.join(",") ?? config.domainName ?? "",
  CertificateArn: fromPortal?.certificateArn ?? config.certificateArn ?? "",
  HostedZoneId: config.hostedZoneId ?? "",
};

run("npm", ["run", "build"]);
run("sam", ["build"]);
run("sam", [
  "deploy",
  "--stack-name", instance.stackName,
  "--region", instance.region,
  "--resolve-s3",
  "--s3-prefix", instance.stackName,
  "--capabilities", "CAPABILITY_IAM",
  "--no-confirm-changeset",
  "--no-fail-on-empty-changeset",
  "--tags", `cirruspage:instance=${instance.name}`,
  "--parameter-overrides", ...Object.entries(parameters).map(([key, value]) => `${key}="${value}"`),
]);

console.log(`\nDeployed ${instance.name}. Create a login with: npm run create-user -- ${instance.name} <email> <password>`);
