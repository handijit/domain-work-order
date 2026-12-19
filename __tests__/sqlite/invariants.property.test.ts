import {
  ledgerInvariants,
  seededRandom,
} from "@handijitcom/domain-stock/testing";
import { describe, expect, test } from "vitest";

import { computeTotal, isCounted, isLocked, lineNet } from "../../lib/index";
import type { WorkOrderLine } from "../../lib/index";
import { openWorld, units } from "../support/world";
import type { World } from "../support/world";

// The service engine's invariants (§3.4) that this package keeps, over random worlds on the real
// ledger under the engine's `warn` policy (negative stock with a warning):
//
// 1. A work order's total is the sum of its `not_required` and `approved` lines only.
// 2. Reservations: a line has at most one open reservation, and only a live reserving stocked
//    line of an open order holds one; a completed order's stocked counted line is issued exactly
//    its quantity (one issue, net of returns), every other line of it nothing; a cancelled
//    order's lines nothing; a free cost line (no card or no warehouse) never; ordinary stock may
//    go below zero, a lot never.
// 3. The ledger less the balances is 0 (the stock's own promises).

const SCRIPTS = 24;
const STEPS = 160;
const TRANSITIONS = [
  "plan",
  "set_out",
  "start",
  "await_approval",
  "await_parts",
  "resume",
  "complete",
  "deliver",
  "close",
  "reopen",
  "cancel",
];
const NEXT: Record<string, readonly string[]> = {
  open: ["start", "start", "plan"],
  planned: ["start"],
  en_route: ["start"],
  in_progress: ["complete", "complete", "complete", "await_parts", "cancel"],
  awaiting_approval: ["resume"],
  awaiting_parts: ["resume"],
  at_external_service: ["resume"],
  completed: ["deliver", "reopen", "reopen"],
  delivered: ["close", "reopen"],
  closed: ["reopen"],
  cancelled: ["start"],
};

type Ids = { orders: string[]; lines: string[] };

/** One random step; refusals are part of the world (they must leave nothing half done). */
const randomStep = (
  w: World,
  ids: Ids,
  items: readonly string[],
  random: () => number
): void => {
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)] as T;
  const roll = random();
  const order = ids.orders.length === 0 ? undefined : pick(ids.orders);
  const lineId = ids.lines.length === 0 ? undefined : pick(ids.lines);
  const line = lineId === undefined ? null : w.service.getLine({ id: lineId });
  const quantity = units(pick([1, 1, 2, 3, 0.5]));
  if (roll < 0.08 || order === undefined) {
    ids.orders.push(w.order().id);
  } else if (roll < 0.35) {
    const carded = random() < 0.8;
    const stocked = random() < 0.85;
    const status = pick([
      "not_required",
      "not_required",
      "approved",
      "pending",
      "rejected",
      "deferred",
    ] as const);
    ids.lines.push(
      w.service.addLine({
        workOrderId: order,
        kind: random() < 0.8 ? "part" : pick(["labour", "service"] as const),
        description: "Kalem",
        ...(carded ? { itemType: "product.variant", itemId: pick(items) } : {}),
        ...(stocked ? { warehouseId: w.warehouse } : {}),
        quantity,
        unitPrice: pick([0, 1_234_567, 999_999, 25_000_000]),
        discountRate: pick([0, 0, 1250, 3333]),
        vatRate: pick([0, 1000, 2000]),
        approvalStatus: status,
        ...(status === "deferred"
          ? { deferUrgency: "soon" as const, deferUntil: "2027-03-01" }
          : {}),
      }).id
    );
  } else if (roll < 0.45 && line !== null) {
    w.service.updateLine({
      id: line.id,
      version: line.version,
      ...(random() < 0.7 ? { quantity } : { itemId: pick(items) }),
    });
  } else if (roll < 0.5 && line !== null) {
    w.service.removeLine({ id: line.id, version: line.version });
  } else if (roll < 0.62 && line !== null) {
    const status = pick([
      "approved",
      "approved",
      "rejected",
      "pending",
      "deferred",
    ] as const);
    w.service.setLineApproval({
      id: line.id,
      version: line.version,
      status,
      ...(status === "deferred"
        ? { deferUrgency: "urgent" as const, deferUntil: "2027-01-15" }
        : {}),
    });
  } else if (roll < 0.66 && line !== null) {
    ids.lines.push(
      w.service.moveLine({
        id: line.id,
        version: line.version,
        toWorkOrderId: pick(ids.orders),
      }).id
    );
  } else if (roll < 0.72) {
    const item = pick(items);
    w.receive(item, pick([1, 2, 5]), pick([10, 99.99, 250]), {
      lotId: item === items[0] ? w.lot(item, pick(["L1", "L2"])) : null,
    });
    w.service.retryReservations({ itemId: item });
  } else {
    const current = w.service.getWorkOrder({ id: order });
    const options =
      current === null || random() < 0.1
        ? TRANSITIONS
        : (NEXT[current.status] ?? TRANSITIONS);
    w.step(order, pick(options), "Gerekçe");
  }
};

const failures = (w: World): string[] => {
  const broken: string[] = [];
  const orders = w.db
    .prepare("SELECT id FROM workorder_work_order WHERE deleted_at IS NULL")
    .all() as { id: string }[];
  for (const { id } of orders) {
    const workOrder = w.service.getWorkOrder({ id });
    if (workOrder === null) continue;
    const lines: readonly WorkOrderLine[] = w.service.listLines({
      workOrderId: id,
    });
    const total = w.service.getTotal({ workOrderId: id });
    // 1. The total counts only not_required and approved lines.
    const counted = lines
      .filter((line) => isCounted(line.approvalStatus))
      .reduce((sum, line) => sum + lineNet(line, workOrder.currency), 0);
    const expected = Object.fromEntries(
      Object.entries(computeTotal(lines, workOrder.currency)).filter(
        ([key]) => key !== "vatByRate"
      )
    );
    if (total?.net !== counted)
      broken.push(`1: ${id} total ${total?.net} ≠ ${counted}`);
    if (
      JSON.stringify(total) !== JSON.stringify({ workOrderId: id, ...expected })
    )
      broken.push(`1: ${id} stored total differs from its lines`);
    // 2. Issues by the order's state.
    const issued = new Map<string, Map<string, number>>();
    for (const part of w.service.issuedParts({ workOrderId: id })) {
      const byKey = issued.get(part.lineId) ?? new Map<string, number>();
      byKey.set(`${part.itemId}|${part.warehouseId}`, part.quantity);
      issued.set(part.lineId, byKey);
    }
    const all = w.db
      .prepare("SELECT * FROM workorder_line WHERE work_order_id = ?")
      .all(id) as Record<string, unknown>[];
    for (const row of all) {
      const live = row.deleted_at === null;
      const stocked =
        row.kind === "part" &&
        row.item_id !== null &&
        row.warehouse_id !== null;
      const key = `${String(row.item_id)}|${String(row.warehouse_id)}`;
      const nets = issued.get(row.id as string) ?? new Map<string, number>();
      const done = ["completed", "delivered", "closed"].includes(
        workOrder.status
      );
      for (const [each, net] of nets) {
        const want =
          done &&
          live &&
          stocked &&
          each === key &&
          isCounted(row.approval_status as WorkOrderLine["approvalStatus"])
            ? (row.quantity as number)
            : 0;
        if ((done || workOrder.status === "cancelled") && net !== want)
          broken.push(`2: line ${String(row.id)} issued ${net} ≠ ${want}`);
      }
      if (
        done &&
        live &&
        stocked &&
        isCounted(row.approval_status as WorkOrderLine["approvalStatus"]) &&
        (nets.get(key) ?? 0) !== row.quantity
      )
        broken.push(`2: line ${String(row.id)} was not issued`);
      if (!stocked && done && [...nets.values()].some((net) => net !== 0))
        broken.push(`2: free cost line ${String(row.id)} has an issue`);
      const holding = w.db
        .prepare(
          "SELECT count(*) AS n FROM stock_reservation WHERE source_type = 'workorder.line' AND source_id = ? AND released_at IS NULL AND deleted_at IS NULL AND quantity > 0"
        )
        .get(row.id as string) as { n: number };
      const mayHold =
        live &&
        stocked &&
        !isLocked(workOrder.status) &&
        ["not_required", "pending", "approved"].includes(
          row.approval_status as string
        );
      if (holding.n > 1 || (holding.n === 1 && !mayHold))
        broken.push(
          `2: line ${String(row.id)} holds ${holding.n} reservations`
        );
    }
  }
  const lotBelow = w.db
    .prepare(
      "SELECT count(*) AS n FROM stock_balance WHERE lot_key <> '' AND quantity < 0"
    )
    .get() as { n: number };
  if (lotBelow.n > 0) broken.push("2: a lot went below zero");
  // 3. The ledger against the balances.
  broken.push(
    ...ledgerInvariants(w.db, () => w.ledger.verify(false), { forbid: false })
  );
  return broken;
};

describe("the engine's invariants over random worlds", () => {
  test(`${String(SCRIPTS)} worlds of ${String(STEPS)} random steps keep them`, () => {
    let refusals = 0;
    let completions = 0;
    let negative = 0;
    for (let seed = 1; seed <= SCRIPTS; seed += 1) {
      const w = openWorld();
      const random = seededRandom(seed);
      const items = [
        w.product("LOT", { tracking: "lot" }),
        w.product("BALATA"),
        w.product("FILTRE"),
      ];
      const ids: Ids = { orders: [], lines: [] };
      for (let step = 0; step < STEPS; step += 1) {
        try {
          randomStep(w, ids, items, random);
        } catch {
          refusals += 1;
        }
        if (step % 20 === 19) {
          expect(failures(w)).toEqual([]);
          negative += (
            w.db
              .prepare(
                "SELECT count(*) AS n FROM stock_balance WHERE quantity < 0"
              )
              .get() as { n: number }
          ).n;
        }
      }
      expect(failures(w)).toEqual([]);
      completions += (
        w.db
          .prepare(
            "SELECT count(*) AS n FROM workflow_transition WHERE transition_key = 'complete'"
          )
          .get() as { n: number }
      ).n;
      w.close();
    }
    // The worlds reach what the invariants speak of.
    expect(completions).toBeGreaterThan(SCRIPTS * 2);
    expect(negative).toBeGreaterThan(0);
    expect(refusals).toBeGreaterThan(0);
    // Random SQLite worlds: about a second locally, several seconds on a shared CI runner.
  }, 60_000);
});
