import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { resolveDesign } from "../shared/design";
import { buildNav, onePageSections, renderPage } from "../shared/render";
import type { Page, Site } from "../shared/types";
import { env, s3 } from "./aws";

/**
 * Renders every published page to static HTML and writes it to the root of the S3 bucket.
 * Pages that were unpublished, trashed or deleted are removed; uploaded media is left alone.
 * Once this runs, the live site needs no database or compute at all.
 */
export async function publishSite(site: Site, pages: Page[]): Promise<void> {
  // Links are root-relative ("/about/"), so pages work on any domain that serves the bucket.
  const base = "";
  const live = pages.filter((p) => p.status === "published");
  const nav = buildNav(live, site.menu);
  const sections = resolveDesign(site.design).layout === "onepage" ? onePageSections(live, nav) : undefined;

  const written = new Set<string>();
  await Promise.all(
    live.map(async (page) => {
      const key = `${page.slug === "home" ? "" : `${page.slug}/`}index.html`;
      written.add(key);
      await s3.send(
        new PutObjectCommand({
          Bucket: env.bucket,
          Key: key,
          Body: renderPage(site, page, nav, { base, sections: page.slug === "home" ? sections : undefined }),
          ContentType: "text/html; charset=utf-8",
          // Short TTL means edits show up quickly without paying for CDN invalidations.
          CacheControl: "public, max-age=60",
        })
      );
    })
  );

  const stale: { Key: string }[] = [];
  let token: string | undefined;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: env.bucket, ContinuationToken: token })
    );
    for (const o of res.Contents ?? []) {
      if (o.Key && o.Key.endsWith("index.html") && !written.has(o.Key)) stale.push({ Key: o.Key });
    }
    token = res.NextContinuationToken;
  } while (token);

  for (let i = 0; i < stale.length; i += 1000) {
    await s3.send(
      new DeleteObjectsCommand({ Bucket: env.bucket, Delete: { Objects: stale.slice(i, i + 1000) } })
    );
  }
}
