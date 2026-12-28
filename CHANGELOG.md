# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.6.0] - 2026-12-28

### Added

- `updateWorkOrder` takes `typeId`: an open work order changes to another active type of the same
  flow (workshop or field); without it nothing changes.

## [1.5.0] - 2026-12-22

### Added

- `moveSubject(type, fromId, toId, reason?)`: when two cards become one, moves the work orders'
  customer and payer accounts, and their objects and origins inside the merge's transaction
  (`SubjectMover`, `SubjectMove`).

## [1.4.0] - 2026-12-16

### Breaking

- Profitability: a carded part line with "Stoktan düş" off now costs its part's average stock
  cost (taken when the order completes) instead of nothing, so its margin changes. By semver
  this is a major; it was released as 1.4.0 and is not republished (no released program
  depended on the old figure). Later changes like it get a major.

### Added

- A line's `stockCost` and the stock hook's optional `averageCost(variantId)` (the stock
  service's). When an order completes, a counted carded part line with "Stoktan düş" off records
  the variant's weighted average cost then, the same basis its issue would have left at; a
  cancellation clears it. Profitability counts it in `partCost` (quantity × `stockCost`), so a
  checked and an unchecked line of the same part give the same cost and margin.
- Schema step 3: `workorder_line.stock_cost`, null on every line from before.
- The memory stock (`/testing`) answers `averageCost`.

### Changed

- A carded part line with "Stoktan düş" off and no `unitCost` of its own is no longer an
  uncosted line when the stock hook gives `averageCost`: it costs nothing before the completion
  (like an issue) and its `stockCost` after it. A `unitCost` it names still counts in
  `materialCost`.

## [1.3.0] - 2026-12-16

### Added

- A line's `deductStock` ("Stoktan düş"; default on, `addLine` and `updateLine` take it). Off, the
  stock never follows the line: no reservation, no issue on completion, never `toOrder`, no
  warehouse needed, `lineStock` is null and a `unitCost` may be given; its amount counts the
  same. Turning it off on an open order releases the line's reservation, on reserves it; a moved
  line keeps it; a serial number goes when it is turned off.
- Schema step 2: `workorder_line.deduct_stock`, on for every line from before.

## [1.2.0] - 2026-12-13

### Added

- `listDeferred({ urgency })`: one urgency or several (`urgent`, `soon`, `watch`); none or an
  empty list is every urgency, an unknown one refuses (`INVALID`, field `urgency`).

## [1.1.0] - 2026-12-13

### Added

- `WORK_ORDER_MODULE` from `/sqlite`: the module (`workorder`) for `@handijitcom/engine-kit`'s migration
  chain, so an engine declares it without an adapter, after `party`.

## [1.0.0] - 2026-12-12

First release under the `@handijitcom` scope: previously `@handijit/domain-work-order` 0.1.2,
unpublished and used by no program. The three entries are the same
(`@handijitcom/domain-work-order`, `/sqlite`, `/testing`). The archive build (with its old peers)
and this one were run side by side on 12,011 random calls of the pure entry and 60 random
scripts of 200 service steps on SQLite with the memory stock (types, orders, coverage, lines,
approvals, deferral, moves, receipts, retries, every transition, free revisits, repeats), each
script read back in full every 25 steps (orders, totals to the kuruş, lines with their stock,
issues, profitability, lists, the stock): no difference once the refusal codes are mapped.

### Changed

- Peers on `@handijitcom/*`: data 2.1, access 1, workflow 1, decimal 1, domain-party 1.1, tr 1.1,
  tr-codes 1, and `@handijitcom/date` 1 for the company's day and the repeat window.
- The customer, the payer and the location reference `party_account` and
  `party_contact_address` (was `cari_…`); one schema step.
- Refusals use ORTAK §10's codes with `details.reason`: `LOCKED` is `WRONG_STATUS` (`locked`),
  `IN_USE` is `WRONG_STATUS` (`removeState`) or `BLOCKED` (`typeInUse`, `typeFlowInUse`), a
  blocked completion `BLOCKED` (`pendingApprovals`, `formIncomplete`), `PERIOD_LOCKED`
  (`periodLocked`). `WORK_ORDER_REFUSAL_CODES` and `workOrderError` are new.
- The stock hook is typed as wide as `@handijitcom/domain-stock`'s service, which fits it.

### Fixed

- K-6: the completion's issue is posted with `allowNegative`, so short ordinary stock goes below
  zero under the engine's `warn` policy instead of refusing the completion.
- A warehouse cleared on a line change and given back by the `defaultWarehouse` hook was written
  empty, so the carded part lost its warehouse and reservation.
- A serial-tracked stocked part was issued without its serial, so the ledger refused every
  completion: a line carries the stock serial (`serial_id`, `assignLineSerial`), its issue and
  returns pass it, and a completion without it is refused `INVALID` on `serialId`
  (`serial_required`). A serial is one physical unit: a line that carries one has quantity 1,
  else `INVALID` on `quantity` (`serial_quantity`); two units are two lines.
- An unknown location crashed on the file's foreign key: it, and an address of another card, is
  refused `INVALID` on `locationId` (through `@handijitcom/domain-party` 1.1's `addresses.get`).
- A lot-tracked part short on completion was refused as a missing lot (`INVALID`): it is
  `BLOCKED` with `details.reason` `"negative_stock"`, as the stock says it.

### Added

- `assignLineSerial` (a write method of the bridge) and `WorkOrderLine.serialId`; the stock hook's
  optional `serials.get`, and the party face's `addresses.get`.

### Removed

- The `program-tools` contract step, the `vendor/` tarballs and the end-to-end tests.
