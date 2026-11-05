import { DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import type { MediaItem } from "../shared/types";
import { env, s3 } from "./aws";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Deliberately excludes SVG, which can carry scripts. */
export const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export interface UploadTarget {
  url: string;
  fields: Record<string, string>;
}

export type Presign = (key: string, contentType: string) => Promise<UploadTarget>;

/**
 * A presigned POST sends the file straight to S3, keeping Lambda out of the data path.
 * Unlike a presigned PUT, the policy lets S3 itself enforce the size limit and content type.
 */
export const presignUpload: Presign = (key, contentType) =>
  createPresignedPost(s3, {
    Bucket: env.bucket,
    Key: key,
    Expires: 300,
    Conditions: [["content-length-range", 1, MAX_UPLOAD_BYTES]],
    Fields: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" },
  });

const prefixFor = (siteId: string) => `sites/${siteId}/media/`;

export const mediaKey = (siteId: string, file: string) => `${prefixFor(siteId)}${file}`;

export async function listMedia(siteId: string): Promise<MediaItem[]> {
  const prefix = prefixFor(siteId);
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
        src: `media/${file}`,
        url: `${env.cdnUrl}/${o.Key}`,
        size: o.Size ?? 0,
        uploadedAt: (o.LastModified ?? new Date()).toISOString(),
      });
    }
    token = res.NextContinuationToken;
  } while (token);
  return items.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export const deleteMedia = (siteId: string, file: string) =>
  s3.send(new DeleteObjectCommand({ Bucket: env.bucket, Key: mediaKey(siteId, file) }));
