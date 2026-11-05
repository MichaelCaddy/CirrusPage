// DynamoDB access. All records live in the content table:
//   Site      PK OWNER#<email>  SK SITE#<id>            (list a user's sites, check ownership)
//   Page      PK SITE#<id>      SK PAGE#<id>
//   Revision  PK SITE#<id>      SK REV#<pageId>#<id>    (ids sort oldest to newest)
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { Page, Revision, Site } from "../shared/types";
import { db, env } from "./aws";

const MAX_REVISIONS = 10;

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

export const listSites = async (email: string) =>
  (await queryAll(`OWNER#${email}`, "SITE#")).map((i) => strip<Site>(i));

export async function getSite(email: string, siteId: string): Promise<Site | null> {
  const { Item } = await db.send(
    new GetCommand({ TableName: env.contentTable, Key: { PK: `OWNER#${email}`, SK: `SITE#${siteId}` } })
  );
  return Item ? strip<Site>(Item) : null;
}

export const putSite = (email: string, site: Site) =>
  db.send(
    new PutCommand({
      TableName: env.contentTable,
      Item: { PK: `OWNER#${email}`, SK: `SITE#${site.id}`, ...site },
    })
  );

export const listPages = async (siteId: string) =>
  (await queryAll(`SITE#${siteId}`, "PAGE#")).map((i) => strip<Page>(i));

export const putPage = (page: Page) =>
  db.send(
    new PutCommand({
      TableName: env.contentTable,
      Item: { PK: `SITE#${page.siteId}`, SK: `PAGE#${page.id}`, ...page },
    })
  );

const revisionKey = (siteId: string, pageId: string) => [`SITE#${siteId}`, `REV#${pageId}#`] as const;

async function revisionItems(siteId: string, pageId: string) {
  const [pk, prefix] = revisionKey(siteId, pageId);
  const items = await queryAll(pk, prefix);
  return items.sort((a, b) => String(a.SK).localeCompare(String(b.SK)));
}

/** Newest first. */
export const listRevisions = async (siteId: string, pageId: string) =>
  (await revisionItems(siteId, pageId)).map((i) => strip<Revision>(i)).reverse();

/** Snapshots a page before it changes, keeping only the most recent revisions. */
export async function addRevision(page: Page): Promise<void> {
  // updatedAt increases with every save, so it is unique per version and sorts chronologically.
  const id = page.updatedAt;
  const [PK, prefix] = revisionKey(page.siteId, page.id);
  const revision: Revision = { id, pageId: page.id, title: page.title, blocks: page.blocks, savedAt: page.updatedAt };
  await db.send(new PutCommand({ TableName: env.contentTable, Item: { PK, SK: `${prefix}${id}`, ...revision } }));
  const items = await revisionItems(page.siteId, page.id);
  await Promise.all(items.slice(0, -MAX_REVISIONS).map((i) => remove(PK, String(i.SK))));
}

/** Permanently removes a page together with its revision history. */
export async function deletePage(page: Page): Promise<void> {
  const items = await revisionItems(page.siteId, page.id);
  await Promise.all(items.map((i) => remove(`SITE#${page.siteId}`, String(i.SK))));
  await remove(`SITE#${page.siteId}`, `PAGE#${page.id}`);
}
