import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
export const s3 = new S3Client({});
export const ssm = new SSMClient({});

export const env = {
  get usersTable() { return process.env.USERS_TABLE ?? "LambdaHostUsers"; },
  get contentTable() { return process.env.CONTENT_TABLE ?? "LambdaHostContent"; },
  get bucket() { return process.env.SITE_BUCKET!; },
  get cdnUrl() { return process.env.CDN_URL!; },
  get jwtParam() { return process.env.JWT_SECRET_PARAM!; },
};
