# Project Name: CirrusPage

## Core Project Overview
- **Purpose**: A content management systems that lets you build and manage websites without needing to write code.  It runs on AWS and is designed to be as cheap to run as possible.  This will be used as an AWS hosting environment to allow people to spin up serverless CMS that will operate based on visitor usage and be nearly zero cost if there is no visitors or edits. There should be no RDS or ongoing container costs. 
- **Tech Stack**: Node.js, DynamoDB, other serverless AWS services as needed
- **Architecture**: npm workspace monorepo. The app lives in `app/`; `template.yaml` (AWS SAM) at the root defines one instance's AWS resources.
  - `app/client/`: the React admin app (page editor, design, settings, users)
  - `app/server/`: the Lambda that serves the admin app and its JSON API, and publishes pages to S3
  - `app/shared/`: code used by both, including the page renderer (`render.ts`), so the editor preview and published pages always match
  - `app/dev/`: the local dev server, with in-memory stand-ins for DynamoDB, S3 and the other AWS services
  - `app/scripts/`: command-line tools for deploying instances and managing users
  - `app/test/` (Vitest) and `app/e2e/` (Playwright): tests

## Code Style & Architecture Guidelines
- Use modern functional components with TypeScript.
- Prefer static website file export instead of database storage and files
- Use AWS native services
- This should be designed with the lowest hosting costs possible based on infrequent website updates
- Use async/await for all database queries—never raw callbacks.
- Have an admin section that allows logon to edit the website
- The edit component can use dynamodb to read and write page details but when saving it should also export to S3 as a static web page

## Common Development Commands
- **Install dependencies**: `npm install`
- **Run dev server**: `npm run dev`
- **Run tests**: `npm run test`
- **Run browser tests**: `npm run test:e2e` (install Chromium once with `npx -w app playwright install --with-deps chromium`)
- **Type-check and build**: `npm run build`
- **Deploy an instance**: `npm run deploy -- <instance>` (needs the AWS SAM CLI and AWS credentials)
- **Add an administrator**: `npm run create-user -- <instance> <email> <password>`
- **Sign a user out everywhere**: `npm run revoke-sessions -- <instance> <email> [--disable | --enable]`
