import { DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { randomUUID } from "node:crypto";
import { MAX_UPLOAD_BYTES, mediaKind, type MediaItem } from "../shared/types";
import { env, s3 } from "./aws";

/** Images are shown on pages, so they are stored with their real type. Deliberately excludes SVG, which can carry scripts. */
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
const IMAGE_EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export interface UploadPlan {
  file: string; // stored name, under media/
  headers: Record<string, string>; // stored with the object, and sent by S3 to every visitor
  maxBytes: number;
}

const readable = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/**
 * Decides how an upload is named and served. Any type of file can be uploaded:
 *  - Images get a random name and their real type, so pages can show them.
 *  - PDFs keep a readable name and open in the browser's PDF viewer.
 *  - Everything else (zip, Office, installers, HTML, SVG…) keeps a readable name and is stored as
 *    application/octet-stream with "Content-Disposition: attachment", so browsers always download
 *    it and never render it. That matters because the site shares its domain with the admin app:
 *    an HTML or SVG file shown in the browser could run scripts there.
 * The type the browser reports is only used to recognise images; it never decides how a file is served.
 */
export function planUpload(originalName: string, contentType: string): UploadPlan {
  const name = originalName.trim().split(/[\\/]/).pop() ?? "";
  const ext = /\.([a-z0-9]{1,10})$/i.exec(name)?.[1].toLowerCase().replace(/^jpeg$/, "jpg");
  const imageExt = ext && IMAGE_TYPES[ext] ? ext : !name ? IMAGE_EXTENSIONS[contentType] : undefined;
  if (imageExt) {
    return { file: `${randomUUID()}.${imageExt}`, headers: { "Content-Type": IMAGE_TYPES[imageExt] }, maxBytes: MAX_UPLOAD_BYTES.image };
  }
  const stem = readable(name.replace(/\.[^.]*$/, "")) || "file";
  const file = `${stem}-${randomUUID().slice(0, 8)}.${ext ?? "bin"}`;
  if (ext === "pdf") return { file, headers: { "Content-Type": "application/pdf" }, maxBytes: MAX_UPLOAD_BYTES.file };
  // Visitors' downloads keep the original name. The plain filename is an ASCII fallback for old browsers.
  const download = name || file;
  const ascii = download.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return {
    file,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(download)}`,
    },
    maxBytes: MAX_UPLOAD_BYTES.file,
  };
}

export interface UploadTarget {
  url: string;
  fields: Record<string, string>;
}

export type Presign = (key: string, headers: Record<string, string>, maxBytes: number) => Promise<UploadTarget>;

/**
 * A presigned POST sends the file straight to S3, keeping Lambda out of the data path.
 * Unlike a presigned PUT, the policy lets S3 itself enforce the size limit and content type.
 */
export const presignUpload: Presign = (key, headers, maxBytes) =>
  createPresignedPost(s3, {
    Bucket: env.bucket,
    Key: key,
    Expires: 300,
    Conditions: [["content-length-range", 1, maxBytes]],
    // Exact-match fields, so the browser can't change how the file will be served.
    Fields: { ...headers, "Cache-Control": "public, max-age=31536000, immutable" },
  });

const prefix = "media/";

export const mediaKey = (file: string) => `${prefix}${file}`;

export async function listMedia(): Promise<MediaItem[]> {
  const items: MediaItem[] = [];
  let token: string | undefined;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: env.bucket, Prefix: prefix, ContinuationToken: token })
    );
    for (const o of res.Contents ?? []) {
      const file = o.Key!.slice(prefix.length);
      items.push({
        file,
        kind: mediaKind(file),
        src: `media/${file}`,
        url: `/${o.Key}`, // the admin and the site share one domain
        size: o.Size ?? 0,
        uploadedAt: (o.LastModified ?? new Date()).toISOString(),
      });
    }
    token = res.NextContinuationToken;
  } while (token);
  return items.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export const deleteMedia = (file: string) =>
  s3.send(new DeleteObjectCommand({ Bucket: env.bucket, Key: mediaKey(file) }));
