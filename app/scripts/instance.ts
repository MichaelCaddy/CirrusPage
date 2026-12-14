// Names and settings of one CirrusPage instance. Each instance is its own CloudFormation stack,
// and everything it owns is named after it (see template.yaml), so several can share an account.
// Optional settings live in instances/<name>.json at the repository root, for example:
//   { "region": "ap-southeast-2", "domainName": "mysite.mydomain.com",
//     "certificateArn": "arn:aws:acm:us-east-1:...", "hostedZoneId": "Z..." }
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** Same rule as InstanceName in template.yaml. */
const NAME_RE = /^[a-z][a-z0-9-]{0,18}[a-z0-9]$/;
const DEFAULT_REGION = "ap-southeast-2";

export interface InstanceConfig {
  region?: string;
  domainName?: string;
  certificateArn?: string;
  hostedZoneId?: string;
}

export interface Instance {
  name: string;
  region: string;
  config: InstanceConfig;
  configFile: string;
  stackName: string;
  usersTable: string;
  contentTable: string;
  jwtParam: string;
  /** Written by the stack (template.yaml), once the instance has been deployed. */
  distributionParam: string;
}

/** Reads an instance's settings, or exits with `usage` when the name is missing or invalid. */
export function loadInstance(name: string | undefined, usage: string): Instance {
  if (!name || !NAME_RE.test(name)) {
    if (name) console.error(`"${name}" isn't a valid instance name: use 2-20 lowercase letters, numbers and hyphens, starting with a letter.`);
    console.error(`Usage: ${usage}`);
    process.exit(1);
  }
  const configFile = join(ROOT, "instances", `${name}.json`);
  const config: InstanceConfig = existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : {};
  const prefix = `cirruspage-${name}`;
  return {
    name,
    region: config.region ?? DEFAULT_REGION,
    config,
    configFile,
    stackName: prefix,
    usersTable: `${prefix}-users`,
    contentTable: `${prefix}-content`,
    jwtParam: `/cirruspage/${name}/jwt-secret`,
    distributionParam: `/cirruspage/${name}/distribution-id`,
  };
}

/**
 * Points the server code's AWS clients at an instance. Call it before importing anything from
 * ../server, because those modules read the region and table names when they load.
 */
export function useInstance(instance: Instance) {
  process.env.AWS_REGION = instance.region;
  process.env.USERS_TABLE = instance.usersTable;
  process.env.CONTENT_TABLE = instance.contentTable;
}
