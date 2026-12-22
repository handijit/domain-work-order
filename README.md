# @handijitcom/domain-work-order

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-work-order.svg)](https://www.npmjs.com/package/@handijitcom/domain-work-order)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-work-order.svg)](./LICENSE)

Work orders for Han Dijit's offline desktop programs: the order, its type and lines, the
customer's approval of each line, deferred work, the part reservations, the derived total, the
lock and the repeat-fault window. The status flow is two `@handijitcom/workflow` flows, so the
history is the flow's ledger; a part's reservation and issue are `@handijitcom/domain-stock`'s,
reached through a structural hook. The package keeps its tables in the program's one SQLite file
under the portfolio's data contract (ORTAK). Its first consumer is the service and work order
engine (`workorder` module) and its first program, the car service.

- **Types, orders, coverage, lines.** A type names its flow (workshop or field), stage set and
  intake form template. An order has a customer (a `@handijitcom/domain-party` account), an
  object (`asset.object`, polymorphic), a parent order, its complaint, category, finding and
  plan. One coverage record says who pays: `paid`, `insurance`, `fleet`, `warranty`,
  `contract` or `free_revisit` (no payer, every line priced 0, a parent order required), with
  the payer account, the cap and the deductible net of VAT. Lines are labour, part, service,
  surcharge or external service, each with an approval status, the performer, an "inside the
  coverage" flag, a serial number and, when the stock does not follow it, its unit cost.
- **Core and side states on `@handijitcom/workflow`.** `open → planned → en_route → in_progress →
completed → delivered → closed`, the side states `awaiting_approval`, `awaiting_parts`,
  `at_external_service`, and `cancelled`. The workshop flow has no `en_route`. Completion is
  blocked while a line waits for approval or the intake form's required fields are empty (a
  hook); a completed, delivered or closed order is locked and opens again only for a manager
  (`workorder.reopen`) with a reason. The host lays its own requirements on any transition
  (`service.visit_complete`, `service.expert_approved`, `service.open_safekeeping`, a sector's
  closing condition).
- **Deferral.** A deferred line needs an urgency (`urgent`, `soon`, `watch`) and a day; its
  outcome is `open`, `moved` or `abandoned`. The deferred list outlives the order and filters by
  customer, object, day, outcome and urgency (one or several).
- **The part reservation rules R1–R6.** Reserve on add and follow the quantity (R1), all or
  nothing, else "Sipariş edilecek" (R2), release on reject, defer, delete and cancel (R3), retry
  the waiting lines when goods arrive (R4), hand over on a move (R5), issue the counted lines on
  completion at the weighted average cost, only the difference after a reopening, everything
  back on a cancellation (R6). Short ordinary stock is issued below zero (service engine §3.4); the ledger
  refuses a lot or a serial number below zero.
- **"Stoktan düş" per line** (`deductStock`, default on). Off, the stock never follows the line:
  no reservation, no issue, never "Sipariş edilecek", no warehouse needed, and it may carry its
  `unitCost` like a free-text part. Its amount counts in the total the same. Without a
  `unitCost` of its own it costs what its issue would have: on completion the line records the
  stock's weighted average cost (`stockCost`, the hook's `averageCost`), and profitability counts
  it in `partCost` like an issue. Turning it off on an
  open order releases the line's reservation; turning it on reserves (R1, R2).
- **The derived total** (`workorder_total`): only `not_required` and `approved` lines, per kind,
  inside (K) and outside (D) the coverage, VAT rounded once per rate.
- **100 % coverage** of statements, branches, functions and lines; the engine's invariants are
  checked over random worlds on the real ledger.

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Tables](#tables)
- [API reference](#api-reference)
- [Refusals](#refusals)
- [Semantics](#semantics)
- [Engine duties](#engine-duties)
- [Migrating from @handijit/domain-work-order](#migrating-from-handijitdomain-work-order)
- [Bundle size](#bundle-size)
- [Merged cards](#merged-cards)
- [Contributing](#contributing)
- [License](#license)

## Requirements

- Node.js 24 or later (`node:sqlite`), or Electron's utility process.
- Peers: `@handijitcom/access` 1, `@handijitcom/data` 2.1, `@handijitcom/date` 1,
  `@handijitcom/decimal` 1, `@handijitcom/domain-party` 1.1 (`addresses.get`), `@handijitcom/tr` 1.1,
  `@handijitcom/tr-codes` 1, `@handijitcom/workflow` 1. The stock hook fits
  `@handijitcom/domain-stock` 1's service; the package does not import it.

## Installation

```sh
npm install @handijitcom/domain-work-order
```

## Quick start

```ts
import { mergePermissions } from "@handijitcom/access";
import { migrateDataTables, createDataContext } from "@handijitcom/data/sqlite";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import {
  compileWorkOrderWorkflows,
  WORK_ORDER_PERMISSIONS,
  WORK_ORDER_TYPE,
} from "@handijitcom/domain-work-order";
import {
  createWorkOrderService,
  migrateWorkOrderSchema,
} from "@handijitcom/domain-work-order/sqlite";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import {
  createWorkflowService,
  migrateWorkflowSchema,
} from "@handijitcom/workflow/sqlite";

// After data's, party's, the stock's and the flow's tables (ORTAK §8 order).
migrateDataTables(db);
migratePartySchema(db);
migrateWorkflowSchema(db);
migrateWorkOrderSchema(db);

const data = createDataContext(db, { actor: () => userId });
let flow;
const workOrders = createWorkOrderService(data, {
  workflow: () => flow,
  party: createPartyStore(data),
  stock: stockService, // @handijitcom/domain-stock's service, with the `warn` policy
});
flow = createWorkflowService(data, {
  workflows: compileWorkOrderWorkflows(),
  permissions,
  permissionRegistry: mergePermissions(
    WORKFLOW_PERMISSIONS,
    WORK_ORDER_PERMISSIONS
  ),
  ...workOrders.workflowParts,
});

const type = workOrders.saveType({ code: "BAKIM", name: "Periyodik bakım" });
const order = workOrders.createWorkOrder({
  typeId: type.id,
  customerAccountId,
});
workOrders.addLine({
  workOrderId: order.id,
  kind: "part",
  itemType: "product.variant",
  itemId: variantId,
  warehouseId,
  quantity: 20_000, // Qty4: 2 pieces
  unitPrice: 1_500_000, // Price4: 150 lira
  vatRate: 2000, // Pct2: 20 %
});
flow.transition(userId, {
  subjectType: WORK_ORDER_TYPE,
  subjectId: order.id,
  transition: "start",
});
```

For an engine's migration chain, `WORK_ORDER_MODULE` (same entry) declares the module as
`@handijitcom/engine-kit`'s `defineEngineModule` takes it: `workorder`, layer `domain`, its tables
and steps, after `party`.

## Tables

Prefix `workorder_` (ORTAK §2); three schema steps (step 2 adds the line's `deduct_stock`, on for
every line from before; step 3 its `stock_cost`), made by `migrateWorkOrderSchema`, declared in
`WORK_ORDER_TABLES`. Class: **A** main, **T** derived, **Y** auxiliary.

| Table                  | Class | What it keeps                                                                                        |
| ---------------------- | ----- | ---------------------------------------------------------------------------------------------------- |
| `workorder_type`       | A     | A type: code (unique among live rows), flow (`workshop`), stage set, intake form template, flags     |
| `workorder_work_order` | A     | An order: number, type, customer, location, object, parent, flow state and stage, texts, plan        |
| `workorder_coverage`   | A     | Who pays and up to how much; one per order among live rows; a free revisit has no payer              |
| `workorder_line`       | A     | A line: kind, card, warehouse, "Stoktan düş", quantity, price, cost, serial, VAT, approval, deferral |
| `workorder_total`      | T     | The order's total from its live lines; never synced, rebuilt by `rebuildTotals`                      |
| `workorder_schema`     | Y     | The tables' version (`migrateModule`)                                                                |

The customer and the payer reference `party_account`, the location `party_contact_address`. The
status history is `workflow_transition`, subject type `workorder.work_order`. A part's
reservation is `stock_reservation` with the source `workorder.line`; its issues and returns are
`stock_movement` rows with the source `workorder.work_order` and the line as `source_line_id`.

## API reference

### Pure (`@handijitcom/domain-work-order`)

Constants (`WORK_ORDER_STATES`, `LINE_KINDS`, `APPROVAL_STATUSES`, `COVERAGE_TYPES`, …), the
error class (`WorkOrderError`, `workOrderError`, `WORK_ORDER_REFUSAL_CODES`), the rules
(`lineNet`, `computeTotal`, `isCounted`, `isReserving`, `isLocked`, `defaultRepeatKeys`), the
flows (`workOrderDefinition`, `compileWorkOrderWorkflows`, `WORK_ORDER_PERMISSIONS`), the texts
(`WORK_ORDER_TEXTS`, `withWorkOrderTexts`) and the service bridge (`createWorkOrderClient`,
`createWorkOrderDispatcher`, `WORK_ORDER_METHODS`, `WORK_ORDER_WRITE_METHODS`).

### Data process (`@handijitcom/domain-work-order/sqlite`)

`migrateWorkOrderSchema`, `workOrderSchemaVersion`, `WORK_ORDER_TABLES` and
`createWorkOrderService(data, options)`, whose methods are `WorkOrderApi` (types, orders,
coverage, lines, approvals, deferral, moves, `retryReservations`, repeats, the lists, totals,
`issuedParts`, `profitability`) plus `workflowParts` and `rebuildTotals`. Each write runs in one
transaction, nested in the caller's.

### Testing (`@handijitcom/domain-work-order/testing`)

`createMemoryStock()`: an in-memory reservation hook for an engine's tests.

## Refusals

A `WorkOrderError` (data's `ServiceError`) with an ORTAK §10 code and `details.reason`:

| Code            | `details.reason`                                                                     | When                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `INVALID`       | `invalid`, `serial_required`, `serial_quantity`                                      | Fields to correct (`fields`); a serial-tracked part without its serial on completion                      |
| `NOT_FOUND`     | `notFound`                                                                           | The record does not exist (any more)                                                                      |
| `WRONG_STATUS`  | `locked`, `removeState`                                                              | A locked order changes; a non-open, non-cancelled one is removed                                          |
| `BLOCKED`       | `pendingApprovals`, `formIncomplete`, `typeInUse`, `typeFlowInUse`, `negative_stock` | A completion while lines wait or the form is empty; a type in use; a lot-tracked part short on completion |
| `PERIOD_LOCKED` | `periodLocked`                                                                       | The completion's stock day is in a locked period                                                          |

A stale `version` is data's `VERSION_CONFLICT`; a lot short where the ledger finds it, or the
`forbid` policy, is the stock's own `BLOCKED` (`negative_stock`).

## Semantics

| Situation                                                    | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A part line is added (`not_required`, `pending`, `approved`) | One reservation for the line, its quantity; none if the stock cannot cover all of it (`toOrder`)                                                                                                                                                                                                                                                                                                                                                                         |
| Its quantity, product card or warehouse changes              | The reservation follows, or lets go when the stock cannot cover the new quantity                                                                                                                                                                                                                                                                                                                                                                                         |
| It is rejected, deferred or removed; the order is cancelled  | Released; nothing moves                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Goods arrive                                                 | `retryReservations({ itemId, warehouseId })`; waiting lines reserve, oldest first                                                                                                                                                                                                                                                                                                                                                                                        |
| A line moves to another order                                | An open reservation is handed over; otherwise the new line reserves anew                                                                                                                                                                                                                                                                                                                                                                                                 |
| The order is completed (any transition into `completed`)     | Counted lines leave the stock at the weighted average cost (posted with `allowNegative`)                                                                                                                                                                                                                                                                                                                                                                                 |
| A completed, delivered or closed order                       | Locked (`WRONG_STATUS`); deferred lines can still move or be given up                                                                                                                                                                                                                                                                                                                                                                                                    |
| A reopened order completes again; is cancelled               | Only the difference moves, returned to the location and lot it left; everything comes back                                                                                                                                                                                                                                                                                                                                                                               |
| A serial-tracked stocked part                                | `assignLineSerial` (the engine's `parts.serial.assign`) sets the stock serial (`serialId`); its issue carries it and leaves from where the serial is; without it the completion is refused (`serial_required`); another card or a line the stock no longer follows clears it. A line with a serial is one unit: another quantity is `INVALID` on `quantity` (`serial_quantity`); two units are two lines. `serialNo` stays text for a customer's own or a non-stock part |
| A location                                                   | A live address of the customer's card (`domain-party` `addresses.get`), else `INVALID` on `locationId`                                                                                                                                                                                                                                                                                                                                                                   |
| Every line write                                             | Takes the line's own `version` (optimistic lock); the order's version is the flow's                                                                                                                                                                                                                                                                                                                                                                                      |
| An order's total                                             | Only `not_required` and `approved` lines; the invoice's VAT stays `@handijitcom/domain-tax`'s                                                                                                                                                                                                                                                                                                                                                                            |
| A unit cost on a stocked part                                | `INVALID`: its cost is its issue                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A free revisit                                               | No payer, cap or deductible; a parent order required; a priced line refused                                                                                                                                                                                                                                                                                                                                                                                              |

## Engine duties

- **Required fields.** The engine's record definitions (`engine-kit`) make a work order's
  account, a line's description and a type's stage set required; the package takes them empty.
- **Negative stock.** The engine installs `@handijitcom/domain-stock`'s `warn` negative stock policy: the
  completion posts with `allowNegative`, so ordinary stock goes below zero with the stock's
  warning report; under `forbid` a short completion is refused.

## Migrating from @handijit/domain-work-order

| 0.1.2                                             | 1.0.0                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `@handijit/*` peers                               | `@handijitcom/*`; dates from `@handijitcom/date`, sorting `compareTr` |
| `cari_account`, `cari_contact_address`            | `party_account`, `party_contact_address`                              |
| Codes `LOCKED`, `IN_USE`                          | `WRONG_STATUS` (`locked`, `removeState`), `BLOCKED` (`typeInUse`, …)  |
| The issue posted without options                  | `post(source, inputs, { allowNegative: true })`                       |
| `program-tools` contract step, `vendor/` tarballs | Removed                                                               |

## Bundle size

Unminified, measured by `npm run size`:

| File                | Raw       | Gzip     |
| ------------------- | --------- | -------- |
| `build/index.mjs`   | 28.00 kB  | 8.84 kB  |
| `build/sqlite.mjs`  | 103.48 kB | 22.69 kB |
| `build/testing.mjs` | 3.68 kB   | 1.18 kB  |

## Merged cards

When two cards become one, `moveSubject(type, fromId, toId, reason?)` moves the work orders'
customer and payer accounts, and their objects and origins. Call it from domain-party's hooks,
inside the merge's transaction; a merge refused later takes everything back.

```ts
const party = createPartyStore(data, {
  onContactMerge: (from, to) => {
    service.moveSubject("party.contact", from, to);
  },
  onAccountMerge: (from, to) => {
    service.moveSubject("party.account", from, to);
  },
});
```

It answers `{ moved, merged }`; each moved row is journaled and keeps its version.

## Contributing

```sh
npm install
npm run verify   # lint, architecture, types, tests (100 % coverage), build, build checks, size, package lint, tarball smoke
```

Code, comments and documents are English; user texts are Turkish and live in
`lib/shared/texts.ts`.

## License

[MIT](./LICENSE)
