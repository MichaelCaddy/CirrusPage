# LambdaHost

A serverless CMS for building and managing websites without writing code. Editors work in a React admin app; every publish writes plain static HTML to S3, so live sites cost almost nothing to host and need no database or running servers.

## How it works

```
Editor's browser ──> API Gateway (/admin/*) ──> Lambda ──> DynamoDB (working copies)
       │                                          │
       │ image uploads (presigned POST)           │ publish: render static HTML
       └──────────────────────────> S3 <──────────┘
                                    │
Visitors ─────────> CloudFront ─────┘   (no Lambda or database involved)
```

One Lambda serves both the admin UI and its JSON API under `/admin`. It only runs while someone is editing. The same renderer (`app/shared/render.ts`) produces the editor preview and the published pages, so they always match.

## Project layout

| Path | Contents |
| --- | --- |
| `app/client/` | React admin app: dashboard, pages list, block editor, media library, settings |
| `app/server/` | Lambda code: routing, auth, DynamoDB access, publishing, media |
| `app/shared/` | Types and the HTML renderer, used by both client and server |
| `app/dev/` | Local dev server with in-memory stand-ins for AWS |
| `app/test/` | API tests |
| `app/e2e/` | Browser tests of the admin app |
| `template.yaml` | AWS SAM template for all infrastructure |

## Local development

Requires **Node.js 22 or newer**. No AWS account is needed; local data lives in memory and is lost when the server stops.

```sh
npm install
npm run dev     # http://localhost:5174/admin, sign in details are printed on start
npm test
```

The browser tests start the dev server themselves. Chromium needs installing once per machine or rebuilt dev container:

```sh
npx -w app playwright install --with-deps chromium
npm run test:e2e
```

## Deploying

Requires the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) and AWS CLI v2.

# AWS CLI v2 (the container runs on x86_64 Linux)
curl "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip
unzip awscliv2.zip && sudo ./aws/install

# SAM CLI
curl -L "https://github.com/aws/aws-sam-cli/releases/latest/download/aws-sam-cli-linux-x86_64.zip" -o sam.zip
unzip sam.zip -d sam-installation && sudo ./sam-installation/install

```sh
# 1. Create the token signing key (once per account and region)
aws ssm put-parameter --region ap-southeast-2 --name /lambdahost/jwt-secret --type SecureString \
  --value "$(openssl rand -base64 48)"

# 2. Build and deploy (samconfig.toml sets the region to ap-southeast-2)
npm run build
sam build
sam deploy --guided

# 3. Create your first login (at least 12 characters)
npm run create-user -- you@example.com "your-long-password"
```

The admin app's address is shown as `AdminUrl` in the stack outputs.

## Costs

There are no fixed-price resources such as RDS or containers. DynamoDB is on-demand, and Lambda and API Gateway charge per request, so idle sites cost close to nothing. S3 storage and CloudFront traffic make up most of the remaining bill.
