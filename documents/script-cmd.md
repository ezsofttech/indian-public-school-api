# To Prevent Uncessary Dev Packages To Installation
npm install --omit=dev
# or
npm ci --omit=dev

# Database Backup & Restore (Mongo DB)
## Inserts initial ((only admin credentials & build structure)) database.
npm run seed

## Creates a backup of your database using scripts/db-backup.js.
npm run backup:db

## Restores database data from an existing backup.
npm run restore:db

# Assets Management
## Creates a backup of application assets such as images and files.
npm run backup:assets

## To migrate local assets to cloudinary
npm run migrate:assets

## To Clean-Up Assest From Cloudinary
npm run cleanup:assets -- --folder <root-folder-name>

## To Clean-Up Everything From Cloudinary
npm run cleanup:root

# Tesing
## Runs all Jest unit tests once.
npm run test

## Continuously watches files and reruns relevant tests when changes occur.
npm run test:watch

## Runs tests and generates a code coverage report.
npm run test:cov

## Runs Jest in debug mode so you can debug tests using a Node.js debugger.
npm run test:debug

## Runs end-to-end tests to verify complete application workflows and API behavior.
npm run test:e2e

# Basic
## Compiles your NestJS TypeScript code into JavaScript inside the dist folder.
npm run build

## Starts the compiled NestJS application using dist/main.js.
npm run start

## Starts the NestJS application in development mode with automatic restart when files change.
npm run start:dev

## Starts the application in development mode with debugging enabled and file watching.
npm run start:debug

## Starts the compiled application in production mode using dist/main.js.
npm run start:prod

## Automatically formats TypeScript files inside src and test using Prettier.
npm run format

## Checks and automatically fixes ESLint issues in TypeScript files.
npm run lint



