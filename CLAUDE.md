# Project Name: CirrusPage

## Core Project Overview
- **Purpose**: A content management systems that lets you build and manage websites without needing to write code.  It runs on AWS and is designed to be as cheap to run as possible.  This will be used as an AWS hosting environment to allow people to spin up serverless CMS that will operate based on visitor usage and be nearly zero cost if there is no visitors or edits. There should be no RDS or ongoing container costs. 
- **Tech Stack**: Node.js, DynamoDB, other serverless AWS services as needed
- **Architecture**: Monorepo split into `/client` and `/server`.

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
- **Database migration**: `npm run db:migrate`
