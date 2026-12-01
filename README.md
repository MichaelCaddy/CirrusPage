# LambdaHost

A serverless CMS for building and managing a website without writing code. Each installation hosts one website, and everyone with a login edits that same site. Editors work in a React admin app; every publish writes plain static HTML to S3, so the live site costs almost nothing to host and needs no database or running servers.

## How it works

```
                                  ┌── /admin, /admin/* ──> API Gateway ──> Lambda ──> DynamoDB (working copies)
Editors and visitors ──> CloudFront                                           │
   (one domain)                   └── everything else ──> S3 <────────────────┘ publish: render static HTML
                                                          ^
Editor's browser ── image uploads (presigned POST) ───────┘
```

One CloudFront distribution serves everything on one domain: the website at `/` comes from S3, and the admin at `/admin` goes to API Gateway. So with a custom domain of `mysite.mydomain.com`, visitors use `https://mysite.mydomain.com` and editors use `https://mysite.mydomain.com/admin`.

One Lambda serves both the admin UI and its JSON API. It only runs while someone is editing; visitors never reach it. It refuses any request that didn't come through CloudFront, using a secret header that CloudFront adds. The same renderer (`app/shared/render.ts`) produces the editor preview and the published pages, so they always match.

The website is published to the root of the bucket (`/`, `/about/`, `/media/…`), and pages link to each other with root-relative addresses. No page can use the address `admin`.

## Project layout

| Path | Contents |
| --- | --- |
| `app/client/` | React admin app: dashboard, pages list, block editor, media library, settings |
| `app/server/` | Lambda code: routing, auth, DynamoDB access, publishing, media |
| `app/shared/` | Types and the HTML renderer, used by both client and server |
| `app/dev/` | Local dev server with in-memory stand-ins for AWS |
| `app/test/` | API tests |
| `app/e2e/` | Browser tests of the admin app |
| `app/scripts/` | Deploy and user management scripts, run per instance |
| `instances/` | Optional settings for each instance (`<name>.json`) |
| `template.yaml` | AWS SAM template for one instance |

## Local development

Requires **Node.js 22 or newer**. No AWS account is needed; local data lives in memory and is lost when the server stops.

```sh
npm install
npm run dev     # http://localhost:5174/admin, sign in details are printed on start
                # the published site is served at http://localhost:5174/
npm test
```

The browser tests start the dev server themselves. Chromium needs installing once per machine or rebuilt dev container:

```sh
npx -w app playwright install --with-deps chromium
npm run test:e2e
```

Each browser test wipes the dev server's website and sets up a fresh one, so the tests run one at a time. Running them against a dev server you already have open replaces the website you were working on there.

## Deploying

Requires the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) and AWS CLI v2:

```sh
# AWS CLI v2 (the container runs on x86_64 Linux)
curl "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip
unzip awscliv2.zip && sudo ./aws/install

# SAM CLI
curl -L "https://github.com/aws/aws-sam-cli/releases/latest/download/aws-sam-cli-linux-x86_64.zip" -o sam.zip
unzip sam.zip -d sam-installation && sudo ./sam-installation/install
```

### Instances

Each deployment is an **instance**: one website with its own users, content, domain and signing key, in its own CloudFormation stack. You give every instance a short name (2–20 lowercase letters, numbers and hyphens, starting with a letter), and all its AWS resources are named after it, so several instances can run in one account and be managed independently.

For an instance called `mysite`:

| Resource | Name |
| --- | --- |
| CloudFormation stack | `lambdahost-mysite` |
| DynamoDB tables | `lambdahost-mysite-users`, `lambdahost-mysite-content` |
| S3 bucket | `lambdahost-mysite-<account id>-<region>` |
| Lambda function | `lambdahost-mysite-editor` |
| API, CloudFront functions and policies | `lambdahost-mysite-…` |
| Token signing key (SSM) | `/lambdahost/mysite/jwt-secret` |

Every resource is also tagged `lambdahost:instance=mysite`, so costs can be split by instance in Cost Explorer once you activate that tag as a cost allocation tag.

```sh
# Create or update an instance. The first deploy also creates its signing key.
npm run deploy -- mysite

# Add the first administrator login (passwords at least 12 characters)
npm run create-user -- mysite you@example.com "your-long-password"
```

Add everyone else on the admin app's **Users** page (see [Managing users](#managing-users)).

The addresses are shown as `SiteUrl` and `AdminUrl` in the stack outputs. Without a custom domain, both use the CloudFront address (`https://dxxxx.cloudfront.net/` and `…/admin`). The first person to sign in sets the website up by choosing its name and a starting design. After that, every user of that instance sees and edits the same website.

#### Instance settings

Optional settings for an instance go in `instances/<name>.json`. The deploy script reads this file every time, so it is the single place to change them:

```json
{
  "region": "ap-southeast-2",
  "domainName": "mysite.mydomain.com",
  "certificateArn": "arn:aws:acm:us-east-1:123456789012:certificate/…",
  "hostedZoneId": "Z0123456789ABC"
}
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `region` | `ap-southeast-2` | Where the instance runs. The user scripts use it too. |
| `domainName` | none | Custom hostname for the site and its admin. |
| `certificateArn` | none | ACM certificate in **us-east-1** covering `domainName`. Required with `domainName`. |
| `hostedZoneId` | none | Route 53 zone for `domainName`. When set, the DNS records are created for you. |

Removing a setting and deploying again removes it from the instance.

#### Using your own domain

To serve an instance at `https://mysite.mydomain.com`, with the admin at `https://mysite.mydomain.com/admin`:

1. **Request a certificate in us-east-1.** CloudFront only uses certificates from that region, wherever the instance runs.

   ```sh
   aws acm request-certificate --region us-east-1 --domain-name mysite.mydomain.com --validation-method DNS
   aws acm describe-certificate --region us-east-1 --certificate-arn <arn from above> \
     --query "Certificate.DomainValidationOptions[0].ResourceRecord"
   ```

   Add the CNAME record that the second command shows to your domain's DNS, then wait for the certificate's status to become `ISSUED` (usually a few minutes). A wildcard certificate such as `*.mydomain.com` can serve several instances.

2. **Add `domainName` and `certificateArn`** (and `hostedZoneId` if the DNS is in Route 53) to `instances/mysite.json`, then run `npm run deploy -- mysite`.

3. **Point the domain at CloudFront** (skip this if you set `hostedZoneId`). Create a CNAME record from `mysite.mydomain.com` to the `CloudFrontDomain` stack output (`dxxxx.cloudfront.net`).

A root domain such as `mydomain.com` can't have a CNAME record. Use Route 53 with `hostedZoneId`, or a DNS provider that supports ALIAS or ANAME records.

#### Removing an instance

This permanently deletes the instance's website, uploads and users:

```sh
aws s3 rm s3://lambdahost-mysite-<account id>-<region> --recursive   # the bucket must be empty first
sam delete --stack-name lambdahost-mysite --region <region>
aws ssm delete-parameter --name /lambdahost/mysite/jwt-secret --region <region>
```

### Managing users

Administrators manage logins on the **Users** page of the admin app. There they can add users, reset passwords, switch a user between administrator and editor, sign a user out everywhere, disable or re-enable an account, and delete it. Editors can change everything about the website but don't see the Users page. Logins made with `create-user`, and any made before roles existed, are administrators.

Nobody can change their own account on the Users page, so an instance always keeps at least one administrator. Resetting a password, disabling an account or deleting it signs that user out straight away.

The scripts below do the same from the command line. They are useful when nobody can sign in as an administrator.

### Signing users out and disabling accounts

```sh
# Sign a user out of every session (e.g. after a password reset or a lost laptop)
npm run revoke-sessions -- mysite you@example.com

# Also block new sign-ins, or allow them again
npm run revoke-sessions -- mysite you@example.com --disable
npm run revoke-sessions -- mysite you@example.com --enable
```

Revocation takes effect on the user's next request. Deleting the user's record also ends their sessions straight away.

After 5 failed sign-ins for one email, or 20 from one IP address, sign-in is paused for the rest of a 15-minute window.

## Costs

There are no fixed-price resources such as RDS or containers. DynamoDB is on-demand, and Lambda and API Gateway charge per request, so an idle site costs close to nothing. S3 storage and CloudFront traffic make up most of the remaining bill.

## Copyright and licence

Copyright © 2026 Michael Caddy ([github.com/MichaelCaddy](https://github.com/MichaelCaddy)). You're free to use LambdaHost to build and host your own websites, but not to sell websites or hosting to other people. See [LICENSE](LICENSE) for the full terms.
