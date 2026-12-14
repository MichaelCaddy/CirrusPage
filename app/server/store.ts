// DynamoDB access. This installation hosts one website, which every user edits. Its records
// live in the content table under one partition:
//   Site      PK SITE  SK SETTINGS
//   Page      PK SITE  SK PAGE#<id>
//   Revision  PK SITE  SK REV#<pageId>#<id>    (ids sort oldest to newest)
//   Domain    PK SITE  SK DOMAIN               (the custom domain, see domain.ts)
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { Page, Revision, Site } from "../shared/types";
import { db, env } from "./aws";
import { HttpError } from "./validate";

const MAX_REVISIONS = 10;
const PK = "SITE";
const SITE_KEY = { PK, SK: "SETTINGS" };

const strip = <T>(item: Record<string, unknown>): T => {
  const { PK, SK, ...rest } = item;
  return rest as T;
};

// Follows pagination: a Query returns at most 1 MB, and a truncated page list passed to the
// publisher would look like deleted pages and take them off the live site.
async function queryAll(pk: string, skPrefix: string): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await db.send(
      new QueryCommand({
        TableName: env.contentTable,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: { ":pk": pk, ":sk": skPrefix },
        ExclusiveStartKey: start,
      })
    );
    items.push(...(res.Items ?? []));
    start = res.LastEvaluatedKey;
  } while (start);
  return items;
}

const remove = (PK: string, SK: string) =>
  db.send(new DeleteCommand({ TableName: env.contentTable, Key: { PK, SK } }));

export async function getSite(): Promise<Site | null> {
  const { Item } = await db.send(new GetCommand({ TableName: env.contentTable, Key: SITE_KEY }));
  return Item ? strip<Site>(Item) : null;
}

/** Saves the site the first time only, so two people setting it up at once can't both succeed. */
export async function createSite(site: Site): Promise<void> {
  try {
    await db.send(
      new PutCommand({
        TableName: env.contentTable,
        Item: { ...SITE_KEY, ...site },
        ConditionExpression: "attribute_not_exists(PK)",
      })
    );
  } catch (err) {
    if ((err as Error).name === "ConditionalCheckFailedException") {
      throw new HttpError(409, "The website has already been set up");
    }
    throw err;
  }
}

export const putSite = (site: Site) =>
  db.send(new PutCommand({ TableName: env.contentTable, Item: { ...SITE_KEY, ...site } }));

export const listPages = async () => (await queryAll(PK, "PAGE#")).map((i) => strip<Page>(i));

export const putPage = (page: Page) =>
  db.send(new PutCommand({ TableName: env.contentTable, Item: { PK, SK: `PAGE#${page.id}`, ...page } }));

const revisionPrefix = (pageId: string) => `REV#${pageId}#`;

async function revisionItems(pageId: string) {
  const items = await queryAll(PK, revisionPrefix(pageId));
  return items.sort((a, b) => String(a.SK).localeCompare(String(b.SK)));
}

/** Newest first. */
export const listRevisions = async (pageId: string) =>
  (await revisionItems(pageId)).map((i) => strip<Revision>(i)).reverse();

/** Snapshots a page before it changes, keeping only the most recent revisions. */
export async function addRevision(page: Page): Promise<void> {
  // updatedAt increases with every save, so it is unique per version and sorts chronologically.
  const id = page.updatedAt;
  const revision: Revision = { id, pageId: page.id, title: page.title, blocks: page.blocks, savedAt: page.updatedAt };
  await db.send(
    new PutCommand({ TableName: env.contentTable, Item: { PK, SK: `${revisionPrefix(page.id)}${id}`, ...revision } })
  );
  const items = await revisionItems(page.id);
  await Promise.all(items.slice(0, -MAX_REVISIONS).map((i) => remove(PK, String(i.SK))));
}

/** Permanently removes a page together with its revision history. */
export async function deletePage(page: Page): Promise<void> {
  const items = await revisionItems(page.id);
  await Promise.all(items.map((i) => remove(PK, String(i.SK))));
  await remove(PK, `PAGE#${page.id}`);
}

// ---------- custom domain ----------
const DOMAIN_KEY = { PK, SK: "DOMAIN" };

export interface DomainRecord {
  /** Set while the site has a custom domain. names[0] is the certificate's main name. */
  names?: string[];
  certificateArn?: string;
  requestedAt?: string;
  /**
   * Certificates of removed domains. CloudFront keeps using a certificate for a few minutes
   * after it is swapped out, and ACM refuses to delete it until then, so deletion is retried.
   */
  retiredCertificates?: string[];
}

export async function getDomainRecord(): Promise<DomainRecord> {
  const { Item } = await db.send(new GetCommand({ TableName: env.contentTable, Key: DOMAIN_KEY }));
  return Item ? strip<DomainRecord>(Item) : {};
}

export const putDomainRecord = (record: DomainRecord) =>
  db.send(new PutCommand({ TableName: env.contentTable, Item: { ...DOMAIN_KEY, ...record } }));

/** Saves a new domain unless another one was added meanwhile, e.g. by a second administrator. */
export async function addDomainRecord(record: DomainRecord): Promise<boolean> {
  try {
    await db.send(
      new PutCommand({
        TableName: env.contentTable,
        Item: { ...DOMAIN_KEY, ...record },
        ConditionExpression: "attribute_not_exists(certificateArn)",
      })
    );
    return true;
  } catch (err) {
    if ((err as Error).name === "ConditionalCheckFailedException") return false;
    throw err;
  }
}

/** Changes only the retired list, so it can't undo a domain being added at the same moment. */
export const setRetiredCertificates = (retiredCertificates: string[]) =>
  db.send(
    new UpdateCommand({
      TableName: env.contentTable,
      Key: DOMAIN_KEY,
      UpdateExpression: "SET retiredCertificates = :r",
      ExpressionAttributeValues: { ":r": retiredCertificates },
    })
  );
