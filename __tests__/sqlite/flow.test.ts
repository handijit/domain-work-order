import { DatabaseSync } from "node:sqlite";

import {
  migrateDataTables,
  savepointTransaction,
} from "@handijitcom/data/sqlite";
import { migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { afterEach, describe, expect, test } from "vitest";

import { WORK_ORDER_TYPE } from "../../lib/index";
import {
  createWorkOrderService,
  migrateWorkOrderSchema,
  WORK_ORDER_SCHEMA_V1_SQL,
  WORK_ORDER_SCHEMA_VERSION,
  WORK_ORDER_TABLES,
  workOrderSchemaVersion,
} from "../../lib/sqlite";
import { caught, kurus, lira, openWorld, units } from "../support/world";
import type { World, WorldOptions } from "../support/world";

const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

const UNKNOWN = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c79";

// A sector layer over the workshop flow: a stage set, and a step into `completed` that names no
// requirement (the package's rules still hold there).
const SECTOR: WorldOptions = {
  layers: {
    workshop: [
      {
        source: "paket.kaporta",
        stageSets: [
          {
            key: "kaporta",
            label: "Kaporta",
            stages: [
              { key: "sokum", label: "Söküm", state: "in_progress" },
              { key: "boya", label: "Boya", state: "in_progress" },
            ],
          },
        ],
        transitions: [
          {
            key: "quick_complete",
            label: "Hızlı tamamla",
            from: ["in_progress"],
            to: "completed",
          },
        ],
      },
    ],
  },
};

describe("the flow's adapter", () => {
  test("a completion by any transition keeps the package's rules", () => {
    let form: true | string = "Kabul formunda kilometre boş.";
    const w = open({ ...SECTOR, hooks: { requiredForm: () => form } });
    const wo = w.order();
    w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      approvalStatus: "pending",
    });
    w.step(wo.id, "start");
    expect(caught(() => w.step(wo.id, "quick_complete"))).toMatchObject({
      name: "WorkOrderError",
      code: "BLOCKED",
      message:
        "Onay bekleyen 1 kalem var: önce onaylatın, reddedin ya da erteleyin.",
      details: { reason: "pendingApprovals", count: 1 },
    });
    // The package's own requirement says the same on `complete`.
    expect(
      w.status(wo.id).transitions.find((t) => t.key === "complete")?.blockers
    ).toMatchObject([
      { kind: "requirement", requirement: "workorder.no_pending_approval" },
      {
        kind: "requirement",
        requirement: "workorder.required_form",
        message: "Kabul formunda kilometre boş.",
      },
    ]);
    const line = w.service.listLines({ workOrderId: wo.id })[0];
    w.service.setLineApproval({
      id: line?.id as string,
      version: line?.version as number,
      status: "approved",
    });
    expect(caught(() => w.step(wo.id, "quick_complete"))).toMatchObject({
      code: "BLOCKED",
      message: "Kabul formunda kilometre boş.",
      details: { reason: "formIncomplete" },
    });
    form = true;
    expect(w.step(wo.id, "quick_complete")).toMatchObject({
      status: "completed",
      completedOn: "2026-12-12",
    });
  });

  test("a stage move inside a state changes no stock", () => {
    const w = open(SECTOR);
    const kaporta = w.service.saveType({
      code: "KAP",
      name: "Kaporta",
      stageSet: "kaporta",
    });
    const balata = w.product("BALATA");
    w.receive(balata, 1, 100);
    const wo = w.service.createWorkOrder({
      typeId: kaporta.id,
      customerAccountId: w.customer,
    });
    w.part(wo.id, balata, 1);
    expect(w.step(wo.id, "start").stage).toBe("sokum");
    w.workflow.moveStage("admin", {
      subjectType: WORK_ORDER_TYPE,
      subjectId: wo.id,
      stage: "boya",
    });
    expect(w.service.getWorkOrder({ id: wo.id })?.stage).toBe("boya");
    expect(w.reserved(balata)).toBe(units(1));
    expect(w.events.at(-1)).toMatchObject({
      type: "workorder.work_order.transitioned",
      from: "in_progress",
      to: "in_progress",
      fromStage: "sokum",
      toStage: "boya",
      transition: null,
      actorId: "admin",
    });
  });

  test("the flow reads what an order is: its values for guards", () => {
    const w = open();
    const wo = w.order({
      complaint: "Ses",
      complaintCategory: "fren",
      coverage: { type: "warranty" },
    });
    w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      unitPrice: lira(10),
    });
    const subject = w.service.workflowParts.subjects[WORK_ORDER_TYPE]?.read(
      wo.id
    );
    expect(subject).toMatchObject({
      id: wo.id,
      state: "open",
      stage: null,
      workflow: "workorder.workshop",
      stageSet: null,
      values: {
        complaint: "Ses",
        complaint_category: "fren",
        finding: "",
        work_done: "",
        type_code: "BAKIM",
        coverage_type: "warranty",
        pending_approvals: 0,
        net: kurus(10),
        line_count: 1,
      },
    });
    const field = w.service.createWorkOrder({
      typeId: w.fieldType.id,
      customerAccountId: w.customer,
    });
    expect(
      w.service.workflowParts.subjects[WORK_ORDER_TYPE]?.read(field.id)
    ).toMatchObject({
      workflow: "workorder.field",
      values: { coverage_type: null },
    });
    expect(
      w.service.workflowParts.subjects[WORK_ORDER_TYPE]?.read(UNKNOWN)
    ).toBeNull();
    // The field flow sets out; reopening needs the permission and a reason.
    w.step(field.id, "plan");
    expect(w.step(field.id, "set_out").status).toBe("en_route");
    w.step(field.id, "start");
    w.step(field.id, "complete");
    expect(
      caught(() =>
        w.workflow.transition("clerk", {
          subjectType: WORK_ORDER_TYPE,
          subjectId: field.id,
          transition: "reopen",
          reason: "x",
        })
      )
    ).toMatchObject({
      code: "BLOCKED",
      details: {
        blockers: [{ kind: "permission", permission: "workorder.reopen" }],
      },
    });
    expect(caught(() => w.step(field.id, "reopen"))).toMatchObject({
      details: { reason: "reasonRequired" },
    });
  });

  test("a reopened order without the stock hook only changes state", () => {
    const w = open({ stock: "none" });
    const wo = w.order();
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.step(wo.id, "reopen", "Ek iş").status).toBe("in_progress");
  });

  test("a free revisit takes its slot, note and reason", () => {
    const w = open();
    const source = w.order();
    const revisit = w.service.createFreeRevisit({
      sourceId: source.id,
      plannedStart: "2026-12-20T09:00",
      plannedEnd: "2026-12-20T10:00",
      note: "Eksik parça",
      reason: "Garanti",
    });
    expect(revisit).toMatchObject({
      parentId: source.id,
      plannedStart: "2026-12-20T09:00",
      note: "Eksik parça",
    });
    expect(w.events.at(-2)).toMatchObject({ reason: "Garanti" });
  });
});

describe("returns after a reopening", () => {
  test("a line that changed its card or stopped being a part gives back what left", () => {
    const w = open();
    const a = w.product("A");
    const b = w.product("B");
    w.receive(a, 5, 100);
    w.receive(b, 5, 100);
    const wo = w.order();
    const first = w.part(wo.id, a, 2);
    const second = w.part(wo.id, a, 1);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.onHand(a)).toBe(units(2));
    w.step(wo.id, "reopen", "Yanlış parça");
    const one = w.service.getLine({ id: first.id });
    w.service.updateLine({
      id: first.id,
      version: one?.version as number,
      itemType: "product.variant",
      itemId: b,
    });
    const two = w.service.getLine({ id: second.id });
    w.service.updateLine({
      id: second.id,
      version: two?.version as number,
      kind: "labour",
    });
    w.step(wo.id, "complete");
    expect(w.onHand(a)).toBe(units(5));
    expect(w.onHand(b)).toBe(units(3));
    expect(
      w.service
        .issuedParts({ workOrderId: wo.id })
        .map((p) => [p.itemId, p.quantity])
    ).toEqual([[b, units(2)]]);
    expect(w.service.lineStock({ id: second.id })).toEqual({
      reserved: 0,
      issued: 0,
      toOrder: false,
    });
  });

  test("a movement of the order that names no line is not a line's issue", () => {
    const w = open();
    const a = w.product("A");
    w.receive(a, 2, 100);
    const wo = w.order();
    w.ledger.post({ type: WORK_ORDER_TYPE, id: wo.id }, [
      {
        variantId: a as never,
        warehouseId: w.warehouse as never,
        direction: -1,
        quantity: units(1) as never,
        kind: "issue",
      },
    ]);
    expect(w.service.issuedParts({ workOrderId: wo.id })).toEqual([]);
  });
});

describe("totals", () => {
  test("worked out when the derived row is missing, rebuilt at will", () => {
    const w = open();
    const a = w.order();
    const b = w.order();
    w.service.addLine({
      workOrderId: a.id,
      kind: "labour",
      quantity: units(2),
      unitPrice: lira(50),
      vatRate: 1000,
    });
    const before = w.service.getTotal({ workOrderId: a.id });
    w.db.exec("DELETE FROM workorder_total");
    expect(w.service.getTotal({ workOrderId: a.id })).toEqual(before);
    expect(w.service.getTotal({ workOrderId: UNKNOWN })).toBeNull();
    expect(w.service.getTotal({ workOrderId: 5 as never })).toBeNull();
    expect(w.service.rebuildTotals()).toBe(2);
    expect(
      w.db.prepare("SELECT count(*) AS n FROM workorder_total").get()
    ).toEqual({ n: 2 });
    w.service.removeWorkOrder({ id: b.id, version: b.version });
    w.db
      .prepare(
        "INSERT INTO workorder_total (work_order_id, currency) VALUES (?, 'TRY')"
      )
      .run(b.id);
    expect(w.service.rebuildTotals([a.id, b.id])).toBe(1);
    expect(
      w.db.prepare("SELECT count(*) AS n FROM workorder_total").get()
    ).toEqual({ n: 1 });
    expect(w.service.listTypes()).toHaveLength(2);
  });
});

describe("the schema", () => {
  test("its steps, recorded, idempotent, inside the host's transaction", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    migratePartySchema(db);
    expect(workOrderSchemaVersion(db)).toBe(0);
    expect(
      migrateWorkOrderSchema(db, { transaction: savepointTransaction(db) })
    ).toEqual({ from: 0, to: 3 });
    expect(WORK_ORDER_SCHEMA_VERSION).toBe(3);
    expect(migrateWorkOrderSchema(db)).toEqual({ from: 3, to: 3 });
    expect(workOrderSchemaVersion(db)).toBe(3);
    expect(WORK_ORDER_SCHEMA_V1_SQL).toContain("REFERENCES party_account (id)");
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'workorder_%' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toEqual([
      "workorder_coverage",
      "workorder_line",
      "workorder_schema",
      "workorder_total",
      "workorder_type",
      "workorder_work_order",
    ]);
    expect(Object.values(WORK_ORDER_TABLES).map((t) => t.name)).toEqual([
      "workorder_type",
      "workorder_work_order",
      "workorder_coverage",
      "workorder_line",
      "workorder_total",
      "workorder_schema",
    ]);
    db.close();
  });
});

describe("the service's options", () => {
  test("without host requirements or a today, the defaults hold", () => {
    const w = open();
    const service = createWorkOrderService(w.data, {
      workflow: () => w.workflow,
      party: w.party,
    });
    expect(Object.keys(service.workflowParts.requirements)).toEqual([
      "workorder.no_pending_approval",
      "workorder.required_form",
    ]);
    expect(
      service.workflowParts.requirements["workorder.required_form"]?.({
        subjectId: w.order().id,
      } as never)
    ).toBe(true);
  });

  test("a user's input of the wrong shape: the fields to correct", () => {
    const w = open();
    const wo = w.order();
    expect(
      caught(() =>
        w.service.updateWorkOrder({
          id: wo.id,
          version: wo.version,
          plannedStart: 900 as never,
          currency: 949 as never,
        })
      ).fields?.map((f) => f.field)
    ).toEqual(["plannedStart", "currency"]);
    expect(
      caught(() =>
        w.service.updateWorkOrder({
          id: wo.id,
          version: wo.version,
          currency: "try",
        })
      ).fields?.map((f) => f.field)
    ).toEqual(["currency"]);
  });
});
