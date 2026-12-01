// Usage: npm run deploy -- <instance>
// Builds the app and creates or updates one instance as the stack lambdahost-<instance>.
// Optional settings such as a custom domain come from instances/<instance>.json (see instance.ts).
// Uses your AWS credentials and needs the AWS SAM CLI.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { loadInstance, ROOT } from "./instance";

const instance = loadInstance(process.argv[2], "npm run deploy -- <instance>");
const { config } = instance;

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

// Every parameter is passed, even when blank: sam deploy would otherwise keep the previous value,
// so removing the domain from the config file would leave it on the stack.
const parameters = {
  InstanceName: instance.name,
  DomainName: config.domainName ?? "",
  CertificateArn: config.certificateArn ?? "",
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
  "--tags", `lambdahost:instance=${instance.name}`,
  "--parameter-overrides", ...Object.entries(parameters).map(([key, value]) => `${key}="${value}"`),
]);

console.log(`\nDeployed ${instance.name}. Create a login with: npm run create-user -- ${instance.name} <email> <password>`);
