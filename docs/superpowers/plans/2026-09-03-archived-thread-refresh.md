# Archived Thread Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent Discord error 50083 from aborting activity refresh and close cleanup when the activity thread is archived.

**Architecture:** Reuse `desarchivar` at the refresh boundary before any thread message operation. Cover the ordering with a Discord-shaped test double so the regression fails without the fix.

**Tech Stack:** TypeScript, discord.js, Node test runner

---

### Task 1: Reopen archived threads before panel refresh

**Files:**
- Create: `src/pruebas/publicar.test.ts`
- Modify: `src/core/publicar.ts`

- [ ] **Step 1: Write the failing test**

Create a fake archived thread whose panel edit throws unless `setArchived(false)` has run, invoke `refrescar`, and assert the event order is `main-edit`, `unarchive`, `panel-edit`.

- [ ] **Step 2: Verify the regression test fails**

Run `node --import tsx --test src/pruebas/publicar.test.ts`. Expect failure with `Thread is archived`.

- [ ] **Step 3: Implement the minimal fix**

Add `await desarchivar(hilo);` after resolving the thread and before fetching its panel in `refrescar`.

- [ ] **Step 4: Verify all checks**

Run `npm test`, `npm run typecheck`, and `npm run build`. Expect all commands to exit successfully.
