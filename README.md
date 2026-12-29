# CirrusPage

A serverless CMS for building and managing a website without writing code. Each installation hosts one website, and everyone with a login edits that same site. Editors work in a React admin app; every publish writes plain static HTML to S3, so the live site costs almost nothing to host and needs no database or running servers.

This has been created through vibe coding using Claude. I am an AWS Certified Solutions Architect but my background is mainly infrastructure, not Web UI. I've used Claude to be able to explain what I'm after from a front end view and iterate through the designs to get to this stage.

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

The browser tests start the dev server themselves. They need Chromium, which the dev container installs when it's built. Without the dev container, install it once per machine:

```sh
npx -w app playwright install --with-deps chromium
npm run test:e2e
```

Each browser test wipes the dev server's website and sets up a fresh one, so the tests run one at a time. Running them against a dev server you already have open replaces the website you were working on there.

## Deploying

Deploying needs three things on the computer you deploy from:

- **[AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)**: `npm run deploy` uses it to build and deploy the stack.
- **[AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)**: the easiest way to sign in to AWS, and used by the maintenance commands below.
- **AWS credentials** for the account to deploy into, for example from `aws configure` or `aws login`. Deploying creates IAM roles, so the credentials need permission to do that.

The dev container (`.devcontainer/`) installs both CLIs automatically when it's built, on Intel/AMD and ARM machines alike, so with it you only need to sign in. Without it, install them with AWS's installers from the links above. Deploy from Linux, macOS, WSL or the dev container: the deploy script doesn't run in the Windows command prompt or PowerShell.

### Instances

Each deployment is an **instance**: one website with its own users, content, domain and signing key, in its own CloudFormation stack. You give every instance a short name (2–20 lowercase letters, numbers and hyphens, starting with a letter), and all its AWS resources are named after it, so several instances can run in one account and be managed independently.

For an instance called `mysite`:

| Resource | Name |
| --- | --- |
| CloudFormation stack | `cirruspage-mysite` |
| DynamoDB tables | `cirruspage-mysite-users`, `cirruspage-mysite-content` |
| S3 bucket | `cirruspage-mysite-<account id>-<region>` |
| Lambda function | `cirruspage-mysite-editor` |
| API, CloudFront functions and policies | `cirruspage-mysite-…` |
| Token signing key (SSM) | `/cirruspage/mysite/jwt-secret` |

Every resource is also tagged `cirruspage:instance=mysite`, so costs can be split by instance in Cost Explorer once you activate that tag as a cost allocation tag.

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
| `domainName` | none | Custom hostname for the site and its admin (comma separated for several). Usually set on the admin app's Domain page instead. |
| `certificateArn` | none | ACM certificate in **us-east-1** covering `domainName`. Required with `domainName`. |
| `hostedZoneId` | none | Route 53 zone for `domainName`. When set, the DNS records are created for you. |

Removing a setting and deploying again removes it from the instance.

#### Using your own domain

Administrators can give a website its own domain from the admin app's **Domain** page, with no deploy needed:

1. **Enter the domain**, e.g. `www.mydomain.com` (optionally ticking *Also use www.* for a root domain). CirrusPage requests a free ACM certificate for it in us-east-1, the only region CloudFront uses, tagged `cirruspage:instance=<name>`.
2. **Add the validation CNAME records** the page shows at the domain's DNS provider. ACM checks for them and issues the certificate, usually within minutes. Leave them in place: ACM uses them to renew the certificate every year.
3. **The domain is connected automatically.** While the page is open it checks every 10 seconds, and as soon as the certificate is issued it adds the domain to the CloudFront distribution's aliases along with the certificate. CloudFront then takes 5–15 minutes to roll the change out.
4. **Point the domain at CloudFront** with the CNAME record the page shows (`mysite.mydomain.com` → `dxxxx.cloudfront.net`). A root domain such as `mydomain.com` can't have a CNAME record: use your DNS provider's ALIAS or ANAME record, or a Route 53 alias record.

*Remove domain* takes the domain off CloudFront and deletes its certificate. CloudFront keeps using a replaced certificate for a few minutes, so if ACM refuses to delete it straight away, it is deleted the next time the Domain page is opened.

A website has one domain at a time (plus its `www.` form). The Lambda reads the distribution's id from the SSM parameter `/cirruspage/<name>/distribution-id`, which the stack creates, and can only manage certificates tagged with its own instance name.

`npm run deploy` keeps a domain added this way: it reads it from the content table and passes it to the stack, so CloudFormation doesn't take it off the distribution again.

##### Setting the domain in the instance settings instead

You can also manage the certificate yourself and set the domain at deploy time. Use either this or the Domain page, not both: the deploy script stops if both have a domain, and the Domain page doesn't let you add one while the instance settings have one.

1. **Request a certificate in us-east-1.**

   ```sh
   aws acm request-certificate --region us-east-1 --domain-name mysite.mydomain.com --validation-method DNS
   aws acm describe-certificate --region us-east-1 --certificate-arn <arn from above> \
     --query "Certificate.DomainValidationOptions[0].ResourceRecord"
   ```

   Add the CNAME record that the second command shows to your domain's DNS, then wait for the certificate's status to become `ISSUED`. A wildcard certificate such as `*.mydomain.com` can serve several instances.

2. **Add `domainName` and `certificateArn`** (and `hostedZoneId` if the DNS is in Route 53) to `instances/mysite.json`, then run `npm run deploy -- mysite`. `domainName` can list several names separated by commas; the certificate must cover them all.

3. **Point the domain at CloudFront** (skip this if you set `hostedZoneId`). Create a CNAME record from `mysite.mydomain.com` to the `CloudFrontDomain` stack output (`dxxxx.cloudfront.net`).

#### Removing an instance

This permanently deletes the instance's website, uploads and users:

```sh
aws s3 rm s3://cirruspage-mysite-<account id>-<region> --recursive   # the bucket must be empty first
sam delete --stack-name cirruspage-mysite --region <region>
aws ssm delete-parameter --name /cirruspage/mysite/jwt-secret --region <region>
```

If the website had a domain added on its Domain page, also delete its certificate in ACM (us-east-1, tagged `cirruspage:instance=mysite`) once the stack is gone.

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

Copyright © 2026 Michael Caddy ([github.com/MichaelCaddy](https://github.com/MichaelCaddy)). You're free to use CirrusPage to build and host your own websites, but not to sell websites or hosting to other people. See [LICENSE](LICENSE) for the full terms.
