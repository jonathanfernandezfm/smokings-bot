# FILL Reservation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make each `FILL` entry reserve one generic party place while leaving role assignment to the leader.

**Architecture:** Keep assigned-role occupancy and `FILL` storage unchanged. Add one capacity query for assigned plus reserved places, then use it consistently in full-state calculation, joins, vacancy offers, and queue promotion. Existing render and titular behavior remain unchanged.

**Tech Stack:** TypeScript, Node.js test runner, Discord.js domain model.

---

### Task 1: Specify reserved-capacity behavior

**Files:**
- Modify: `src/pruebas/actividad.test.ts`

- [x] **Step 1: Replace contradictory FILL assertions and add admission regressions**

Add tests proving that `FILL` contributes to full state without becoming a titular, a role join is queued when the last generic place is reserved, moving that filler into a free role succeeds, and excess `FILL` entries remain allowed.

- [x] **Step 2: Add vacancy and promotion regressions**

Add tests proving a reserved place suppresses a role-queue offer and prevents `promocionarCola`, while surplus unreserved capacity remains available.

- [x] **Step 3: Run the focused test file and verify RED**

Run: `node --import tsx --test src/pruebas/actividad.test.ts`

Expected: assertion failures showing that current `estaLlena`, `unirse`, `siguienteParaHueco`, and `promocionarCola` ignore `FILL` reservations.

### Task 2: Apply the capacity invariant

**Files:**
- Modify: `src/core/actividad.ts`

- [x] **Step 1: Add effective occupancy query**

Add `plazasComprometidas(a, excluirUsuarioId?)`, counting assigned occupants plus `FILL`, capped at total capacity, with optional exclusion so an existing filler can convert their own reservation into a role assignment.

- [x] **Step 2: Use effective occupancy for full state and joins**

Make `estaLlena` use committed capacity. In `unirse`, send a role selection to its queue when either that role is full or no generic capacity remains after excluding the joining user's existing assigned/FILL place.

- [x] **Step 3: Protect reservations in offers and bulk promotion**

Return no candidate from `siguienteParaHueco` while effective capacity is full. Stop each `promocionarCola` promotion once all unreserved capacity has been consumed.

- [x] **Step 4: Run focused tests and verify GREEN**

Run: `node --import tsx --test src/pruebas/actividad.test.ts`

Expected: all activity tests pass.

### Task 3: Align documentation and verify

**Files:**
- Modify: `README.md`
- Modify: `src/tipos.ts`
- Modify: `src/core/permisos.ts`

- [x] **Step 1: Update user-facing and inline semantics**

Replace statements saying `FILL` does not occupy a place with the reservation rule. Preserve the distinction that fillers are not titulares and require leader assignment.

- [x] **Step 2: Run the complete verification suite**

Run: `npm test`

Expected: all tests pass with no failures.

Run: `npm run typecheck`

Expected: TypeScript exits successfully with no diagnostics.

- [x] **Step 3: Inspect the final diff**

Run: `git diff --check` and `git diff --stat`.

Expected: no whitespace errors; changes are limited to the plan, tests, capacity logic, and matching documentation.
