# Geovanne Navalta — Google Drive Storage Audit

Developer: [Geovanne Navalta](https://geovannenavalta.com/).

A Google Apps Script utility for reporting storage usage, file categories and
large files. The existing code uses a persisted scan state, bounded batches
and continuation triggers. It creates a report in the user's Drive; it does
not delete or modify files being audited.

## Usage

1. Create a standalone Google Apps Script project in your own account.
2. Paste the contents of `Google_Drive_Storage_Audit.gs` into Code.gs.
3. Review the requested authorization scopes and choose only an account you
   are authorized to audit.
4. Run `startDriveAudit()`. Use `showDriveAuditStatus()` to check progress
   and `cancelDriveAudit()` to stop future continuation triggers.
5. Review the generated report privately. It contains filenames, sizes and
   file references and should not be published.

This portfolio package contains code, not a report or live account data.
The original app logic and Filipino runtime log messages are unchanged.

## Offline tests

Run `node tests/helpers.test.cjs` with Node.js. These tests validate format
and MIME helpers without connecting to Google. Google authorization,
trigger quotas and a live account scan have not been tested in this review.
