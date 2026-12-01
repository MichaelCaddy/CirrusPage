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
| `template.yaml` | AWS SAM template for all infrastructure |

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

# 3. Create a login for each person who edits the site (passwords at least 12 characters)
npm run create-user -- you@example.com "your-long-password"
```

The admin app's address is shown as `AdminUrl` in the stack outputs, and the website's as `SiteUrl`. Without a custom domain, both use the CloudFront address (`https://dxxxx.cloudfront.net/` and `…/admin`). The first person to sign in sets the website up by choosing its name and a starting design. After that, every user sees and edits the same website.

### Using your own domain

To serve the site at, say, `https://mysite.mydomain.com` and the admin at `https://mysite.mydomain.com/admin`:

1. **Request a certificate in us-east-1.** CloudFront only uses certificates from that region, wherever the stack is deployed.

   ```sh
   aws acm request-certificate --region us-east-1 --domain-name mysite.mydomain.com --validation-method DNS
   aws acm describe-certificate --region us-east-1 --certificate-arn <arn from above> \
     --query "Certificate.DomainValidationOptions[0].ResourceRecord"
   ```

   Add the CNAME record that the second command shows to your domain's DNS, then wait for the certificate's status to become `ISSUED` (usually a few minutes).

2. **Deploy with the domain.** Add the parameters to `parameter_overrides` in `samconfig.toml` so that every later deploy keeps them:

   ```toml
   parameter_overrides = "JwtSecretParam=\"/lambdahost/jwt-secret\" DomainName=\"mysite.mydomain.com\" CertificateArn=\"arn:aws:acm:us-east-1:...\""
   ```

   If the domain's DNS is in Route 53, also add `HostedZoneId=\"Z...\"` and the stack creates the DNS records for you. Then run `sam deploy`.

3. **Point the domain at CloudFront** (skip this if you gave a `HostedZoneId`). Create a CNAME record from `mysite.mydomain.com` to the `CloudFrontDomain` stack output (`dxxxx.cloudfront.net`).

A root domain such as `mydomain.com` can't have a CNAME record. Use Route 53 with `HostedZoneId`, or a DNS provider that supports ALIAS or ANAME records.

### Signing users out and disabling accounts

```bash
# Sign a user out of every session (e.g. after a password reset or a lost laptop)
npm run revoke-sessions -- you@example.com

# Also block new sign-ins, or allow them again
npm run revoke-sessions -- you@example.com --disable
npm run revoke-sessions -- you@example.com --enable
```

Revocation takes effect on the user's next request. Deleting the user's record also ends their sessions straight away.

After 5 failed sign-ins for one email, or 20 from one IP address, sign-in is paused for the rest of a 15-minute window.

## Costs

There are no fixed-price resources such as RDS or containers. DynamoDB is on-demand, and Lambda and API Gateway charge per request, so an idle site costs close to nothing. S3 storage and CloudFront traffic make up most of the remaining bill.

## Copyright and licence

Copyright © 2026 Michael Caddy ([github.com/MichaelCaddy](https://github.com/MichaelCaddy)). You're free to use LambdaHost to build and host your own websites, but not to sell websites or hosting to other people. See [LICENSE](LICENSE) for the full terms.
