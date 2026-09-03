# Archived Thread Refresh Design

## Problem

`refrescar` edits the activity panel while its thread may be archived. Discord rejects the edit with error 50083, aborting the interaction and any subsequent close cleanup.

## Design

Before fetching or editing the panel, `refrescar` will reopen a manageable archived thread using the existing `desarchivar` helper. The rest of the refresh and close flows remain unchanged, including archiving only after the close summary and panel cleanup have completed.

## Verification

An integration-style unit test will use Discord-shaped channel/message doubles and assert that refreshing an archived thread calls `setArchived(false)` before editing its panel. The full test suite, typecheck, and production build must pass.
