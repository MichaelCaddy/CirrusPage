import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Lambda always sets AWS_REGION; the fallback covers local scripts such as create-user.
export const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "ap-southeast-2";

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
  marshallOptions: { removeUndefinedValues: true },
});
export const s3 = new S3Client({ region });
export const ssm = new SSMClient({ region });

export const env = {
  get usersTable() { return process.env.USERS_TABLE ?? "LambdaHostUsers"; },
  get contentTable() { return process.env.CONTENT_TABLE ?? "LambdaHostContent"; },
  get bucket() { return process.env.SITE_BUCKET!; },
  /** Set when deployed behind CloudFront, which adds it to every request (see http.ts). */
  get originSecret() { return process.env.ORIGIN_SECRET ?? ""; },
  get jwtParam() { return process.env.JWT_SECRET_PARAM!; },
};
