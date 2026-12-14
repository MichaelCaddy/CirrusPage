// The website's own domain ("bring your own domain"), managed on the admin app's Domain page.
//
//  1. An administrator enters a hostname. We request a free ACM certificate for it in us-east-1
//     (the only region CloudFront uses) with DNS validation.
//  2. The page shows the CNAME records ACM wants. The owner adds them at their DNS provider and
//     ACM issues the certificate, usually within minutes of the records appearing.
//  3. The next time the page checks (it polls while waiting), the hostname is added to the
//     CloudFront distribution's aliases together with the certificate.
//  4. The owner points the hostname at the distribution with one more CNAME record.
//
// Live state (certificate status, aliases) is always read from ACM and CloudFront; DynamoDB only
// remembers which certificate belongs to this site. Note that `npm run deploy` passes the domain
// to CloudFormation (scripts/deploy.ts), or a deploy would take the aliases off again.
import {
  DeleteCertificateCommand,
  DescribeCertificateCommand,
  RequestCertificateCommand,
  type CertificateDetail,
} from "@aws-sdk/client-acm";
import { GetDistributionCommand, UpdateDistributionCommand, type DistributionConfig } from "@aws-sdk/client-cloudfront";
import { GetParameterCommand } from "@aws-sdk/client-ssm";
import type { CertificateStatus, DnsRecord, DomainInfo } from "../shared/types";
import { acm, cloudfront, env, ssm } from "./aws";
import * as store from "./store";
import { HttpError, str } from "./validate";

/** Certificates carry the instance's name, and IAM only lets the instance manage its own (template.yaml). */
export const CERTIFICATE_TAG = "lambdahost:instance";

// Matches the ViewerCertificate in template.yaml, so a later deploy changes nothing.
const VIEWER_CERTIFICATE = { SSLSupportMethod: "sni-only", MinimumProtocolVersion: "TLSv1.2_2021" } as const;

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
// Addresses that belong to AWS can't be certified by a customer, and would only confuse things.
const RESERVED_SUFFIXES = ["cloudfront.net", "amazonaws.com", "localhost"];

const invalid = (shown: string) =>
  new HttpError(400, `"${shown}" isn't a domain name. Enter one like www.example.com, without https:// or a path.`);

/**
 * Turns what someone typed (perhaps "https://Shop.Example.com/" or an international name) into a
 * lowercase ASCII hostname, or throws a 400 explaining what's wrong.
 */
export function parseHostname(input: unknown): string {
  const typed = str(input, 300).trim();
  const text = typed.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  if (!text) throw new HttpError(400, "Please enter a domain name");
  if (/[@:\s*]/.test(text)) throw invalid(typed);
  let host: string;
  try {
    host = new URL(`http://${text}`).hostname; // also converts international names to punycode
  } catch {
    throw invalid(typed);
  }
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2 || !labels.every((l) => LABEL_RE.test(l)) || !TLD_RE.test(labels.at(-1)!)) {
    throw invalid(typed);
  }
  if (RESERVED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) {
    throw new HttpError(400, `${host} belongs to AWS. Enter a domain you own.`);
  }
  return host;
}

/** The names to certify and serve: the hostname, plus its www. form when asked for. */
export function domainNames(body: any): string[] {
  const host = parseHostname(body?.domain);
  return body?.includeWww === true && !host.startsWith("www.") ? [host, `www.${host}`] : [host];
}

// ---------- CloudFront ----------
// The stack stores the distribution's id in SSM (see DistributionIdParameter in template.yaml).
let distributionId: string | undefined;

async function getDistributionId(): Promise<string> {
  if (!distributionId) {
    const { Parameter } = await ssm.send(new GetParameterCommand({ Name: env.distributionParam }));
    if (!Parameter?.Value) throw new Error(`${env.distributionParam} is empty`);
    distributionId = Parameter.Value;
  }
  return distributionId;
}

interface LiveDistribution {
  id: string;
  etag: string;
  domainName: string;
  deployed: boolean;
  aliases: string[];
  certificateArn?: string;
  config: DistributionConfig;
}

async function readDistribution(): Promise<LiveDistribution> {
  const id = await getDistributionId();
  const { Distribution: d, ETag } = await cloudfront.send(new GetDistributionCommand({ Id: id }));
  if (!d?.DistributionConfig || !ETag) throw new Error(`CloudFront distribution ${id} not found`);
  return {
    id,
    etag: ETag,
    domainName: d.DomainName!,
    deployed: d.Status === "Deployed",
    aliases: d.DistributionConfig.Aliases?.Items ?? [],
    certificateArn: d.DistributionConfig.ViewerCertificate?.ACMCertificateArn,
    config: d.DistributionConfig,
  };
}

/**
 * Serves exactly `names` with `certificateArn`, or no custom names with CloudFront's own certificate.
 * Retries when someone else changed the distribution between our read and write.
 */
async function setAliases(names: string[], certificateArn?: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const live = await readDistribution();
    const config: DistributionConfig = {
      ...live.config,
      Aliases: { Quantity: names.length, Items: names },
      // Built from scratch: the config CloudFront returns also carries deprecated fields
      // (Certificate, CertificateSource) that it rejects if they disagree with the new ones.
      ViewerCertificate: certificateArn
        ? { ACMCertificateArn: certificateArn, ...VIEWER_CERTIFICATE }
        : { CloudFrontDefaultCertificate: true },
    };
    try {
      await cloudfront.send(new UpdateDistributionCommand({ Id: live.id, IfMatch: live.etag, DistributionConfig: config }));
      return;
    } catch (err) {
      if ((err as Error).name === "PreconditionFailed" && attempt < 3) continue;
      throw err;
    }
  }
}

const isConnected = (live: LiveDistribution, names: string[], certificateArn: string) =>
  live.certificateArn === certificateArn && names.every((n) => live.aliases.includes(n));

/** Explains a failed attempt to add the names to CloudFront. */
function connectProblem(err: unknown, names: string[]): string {
  switch ((err as Error).name) {
    case "CNAMEAlreadyExists":
      return `${names.join(" or ")} is already in use on another CloudFront distribution, perhaps another website. Remove it there, then check again.`;
    case "InvalidViewerCertificate":
      return "CloudFront doesn't accept the certificate yet. This usually sorts itself out within a few minutes.";
    default:
      console.error(err);
      return "Connecting the domain to CloudFront failed. It will be tried again the next time this page checks.";
  }
}

// ---------- ACM ----------
interface CertificateState {
  status: CertificateStatus;
  failureReason?: string;
  records: DnsRecord[];
}

const trimDot = (name: string) => name.replace(/\.$/, "");

const FAILURE_REASONS: Record<string, string> = {
  CAA_ERROR: "Your domain's CAA DNS records don't allow Amazon to issue certificates for it. Add a CAA record for amazon.com, then remove this domain and add it again.",
  DOMAIN_NOT_ALLOWED: "Amazon won't issue certificates for this domain.",
  ADDITIONAL_VERIFICATION_REQUIRED: "Amazon needs more information before it can certify this domain. Contact AWS Support.",
};

function describeFailure(c: CertificateDetail): string {
  if (c.Status === "VALIDATION_TIMED_OUT") {
    return "The DNS records weren't found within 72 hours, so the request expired. Remove this domain and add it again, then add the new records.";
  }
  return FAILURE_REASONS[c.FailureReason ?? ""] ?? `The certificate couldn't be issued (${c.FailureReason ?? c.Status}). Remove this domain and add it again.`;
}

async function describeCertificate(certificateArn: string): Promise<CertificateState> {
  let c: CertificateDetail | undefined;
  try {
    c = (await acm.send(new DescribeCertificateCommand({ CertificateArn: certificateArn }))).Certificate;
  } catch (err) {
    if ((err as Error).name !== "ResourceNotFoundException") throw err;
  }
  if (!c) return { status: "failed", failureReason: "The certificate has been deleted. Remove this domain and add it again.", records: [] };

  // The www. and bare forms of a name can share one record, so list each record once.
  const records = new Map<string, DnsRecord>();
  for (const option of c.DomainValidationOptions ?? []) {
    const r = option.ResourceRecord;
    if (!r?.Name || !r.Value) continue;
    const verified = option.ValidationStatus === "SUCCESS" || records.get(r.Name)?.verified === true;
    records.set(r.Name, { type: "CNAME", name: trimDot(r.Name), value: trimDot(r.Value), verified });
  }
  const list = [...records.values()];

  if (c.Status === "ISSUED") return { status: "issued", records: list };
  // ACM takes a few seconds after the request to produce the records.
  if (c.Status === "PENDING_VALIDATION") return { status: list.length ? "pending" : "requested", records: list };
  return { status: "failed", failureReason: describeFailure(c), records: list };
}

async function deleteCertificate(certificateArn: string): Promise<boolean> {
  try {
    await acm.send(new DeleteCertificateCommand({ CertificateArn: certificateArn }));
    return true;
  } catch (err) {
    const name = (err as Error).name;
    if (name === "ResourceNotFoundException") return true;
    if (name !== "ResourceInUseException") console.error(err);
    return false;
  }
}

/** Deletes certificates of removed domains once CloudFront has let go of them. */
async function deleteRetired(record: store.DomainRecord): Promise<void> {
  const retired = record.retiredCertificates ?? [];
  if (!retired.length) return;
  const deleted = await Promise.all(retired.map(deleteCertificate));
  const left = retired.filter((_, i) => !deleted[i]);
  if (left.length !== retired.length) await store.setRetiredCertificates(left);
}

// ---------- API ----------
/**
 * Reports the domain's progress, and connects it to CloudFront as soon as its certificate is
 * issued. The Domain page calls this repeatedly while it waits.
 */
export async function getDomain(): Promise<DomainInfo> {
  const record = await store.getDomainRecord();
  const [live] = await Promise.all([readDistribution(), deleteRetired(record)]);
  const { names, certificateArn, requestedAt } = record;
  const deploymentDomains = live.aliases.filter((a) => !names?.includes(a));
  if (!names?.length || !certificateArn) return { cloudFrontDomain: live.domainName, domain: null, deploymentDomains };

  const certificate = await describeCertificate(certificateArn);
  let connected = isConnected(live, names, certificateArn);
  let deployed = live.deployed;
  let problem: string | undefined;
  if (certificate.status === "issued" && !connected) {
    try {
      await setAliases(names, certificateArn);
      connected = true;
      deployed = false;
    } catch (err) {
      problem = connectProblem(err, names);
    }
  }

  return {
    cloudFrontDomain: live.domainName,
    deploymentDomains,
    domain: {
      names,
      certificate: certificate.status,
      failureReason: certificate.failureReason,
      validationRecords: certificate.records,
      trafficRecords: names.map((name) => ({ type: "CNAME", name, value: live.domainName })),
      connected,
      deployed,
      problem,
      requestedAt: requestedAt ?? "",
    },
  };
}

/** Requests a certificate for a new domain. CloudFront gets the domain once ACM issues it. */
export async function addDomain(body: any): Promise<DomainInfo> {
  const names = domainNames(body);
  const record = await store.getDomainRecord();
  if (record.certificateArn) throw new HttpError(409, "This website already has a domain. Remove it first to use a different one.");
  const live = await readDistribution();
  if (live.aliases.length) {
    throw new HttpError(409, `This website's domain (${live.aliases.join(", ")}) is set in its deployment settings. Remove it there before adding one here.`);
  }

  let certificateArn: string | undefined;
  try {
    ({ CertificateArn: certificateArn } = await acm.send(
      new RequestCertificateCommand({
        DomainName: names[0],
        SubjectAlternativeNames: names.length > 1 ? names : undefined,
        ValidationMethod: "DNS",
        Tags: [{ Key: CERTIFICATE_TAG, Value: env.instanceName }],
      })
    ));
  } catch (err) {
    const name = (err as Error).name;
    if (name === "InvalidDomainValidationOptionsException" || name === "InvalidParameterException") {
      throw new HttpError(400, `Amazon won't issue a certificate for ${names.join(" and ")}.`);
    }
    if (name === "LimitExceededException") {
      throw new HttpError(429, "This AWS account has reached its limit of certificate requests. Try again later or ask AWS Support to raise it.");
    }
    throw err;
  }
  if (!certificateArn) throw new Error("ACM returned no certificate ARN");

  const saved = await store.addDomainRecord({ ...record, names, certificateArn, requestedAt: new Date().toISOString() });
  if (!saved) {
    await deleteCertificate(certificateArn);
    throw new HttpError(409, "Another administrator has just added a domain. Reload the page to see it.");
  }
  return getDomain();
}

/** Takes the domain off CloudFront and deletes its certificate (later, if CloudFront still holds it). */
export async function removeDomain(): Promise<DomainInfo> {
  const record = await store.getDomainRecord();
  const { names = [], certificateArn } = record;
  if (!certificateArn) throw new HttpError(404, "This website has no domain to remove");

  const live = await readDistribution();
  if (live.certificateArn === certificateArn || live.aliases.some((a) => names.includes(a))) {
    const others = live.aliases.filter((a) => !names.includes(a));
    // Other names would be left without a certificate. Only possible if someone edited the distribution by hand.
    if (others.length) throw new HttpError(409, `The website also answers to ${others.join(", ")}, which were added outside LambdaHost. Remove those first.`);
    await setAliases([]);
  }
  await store.putDomainRecord({ retiredCertificates: [...(record.retiredCertificates ?? []), certificateArn] });
  return getDomain();
}
