import { DatabaseSync } from "node:sqlite";

import { mergePermissions } from "@handijitcom/access";
import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import { asPrice4, asQty4 } from "@handijitcom/decimal";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import {
  createProductService,
  migrateProductSchema,
} from "@handijitcom/domain-product/sqlite";
import type { ProductInput } from "@handijitcom/domain-product";
import { productInput } from "@handijitcom/domain-product/testing";
import {
  createStockService,
  migrateStockSchema,
} from "@handijitcom/domain-stock/sqlite";
import type { StockService } from "@handijitcom/domain-stock/sqlite";
import type { NegativeStockPolicy } from "@handijitcom/domain-stock";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import type { WorkflowExtension } from "@handijitcom/workflow";
import {
  createWorkflowService,
  migrateWorkflowSchema,
} from "@handijitcom/workflow/sqlite";
import { createPermissionTable } from "@handijitcom/workflow/testing";

import {
  compileWorkOrderWorkflows,
  WORK_ORDER_PERMISSIONS,
  WORK_ORDER_TYPE,
} from "../../lib/index";
import type {
  WorkOrder,
  WorkOrderEvent,
  WorkOrderHooks,
  WorkOrderRequirementCheck,
  WorkOrderStock,
  WorkOrderType,
} from "../../lib/index";
import {
  createWorkOrderService,
  migrateWorkOrderSchema,
} from "../../lib/sqlite";
import type { SubjectMover, WorkOrderService } from "../../lib/sqlite";
import { createMemoryStock } from "../../lib/testing";
import type { MemoryStock } from "../../lib/testing";

/** 12 December 2026, 12:00 in Istanbul. */
const START = Date.UTC(2026, 11, 12, 9, 0, 0);
const DAY = 86_400_000;

/** `n` base units as `Qty4`. */
const units = (n: number): number => asQty4(Math.round(n * 10_000));
/** `n` lira as `Price4`. */
const lira = (n: number): number => asPrice4(Math.round(n * 10_000));
/** `n` lira as kuruş. */
const kurus = (n: number): number => Math.round(n * 100);

type WorldOptions = {
  /**
   * The reservation hook: the real ledger (default), the memory one, the ledger without its
   * `averageCost` (a host on an older stock face), or none.
   */
  stock?: "ledger" | "memory" | "no-average" | "none";
  /** The ledger's negative stock policy; default `warn`. */
  policy?: NegativeStockPolicy;
  hooks?: WorkOrderHooks;
  hostRequirements?: readonly WorkOrderRequirementCheck[];
  layers?: { field?: WorkflowExtension[]; workshop?: WorkflowExtension[] };
  /** Default the file's clock in Istanbul. */
  today?: () => string;
  repeatWindowDays?: () => number;
  numbering?: { prefix?: string; width?: number };
};

/**
 * A program's file with data's, party's, the card's, the ledger's, the flow's and the work
 * order's tables; a clock one second on at each read; the user `admin` with every permission.
 */
const openWorld = (options: WorldOptions = {}) => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateProductSchema(db);
  migrateStockSchema(db);
  migrateWorkflowSchema(db);
  migrateWorkOrderSchema(db);
  let time = START;
  let policy: NegativeStockPolicy = options.policy ?? "warn";
  const data: DataContext = createDataContext(db, {
    now: () => (time += 1000),
    actor: () => "admin",
  });
  const party = createPartyStore(data);
  let ledger: StockService | null = null;
  const card = createProductService(data, {
    onEvent: (event) => ledger?.onProductEvent(event),
  });
  ledger = createStockService(data, {
    timeZone: "Europe/Istanbul",
    negativeStock: () => policy,
  });
  const memory: MemoryStock = createMemoryStock();
  const kind = options.stock ?? "ledger";
  const stock: WorkOrderStock | undefined =
    kind === "ledger"
      ? ledger
      : kind === "memory"
        ? memory
        : kind === "no-average"
          ? ({ ...ledger, averageCost: undefined } as unknown as WorkOrderStock)
          : undefined;
  const events: WorkOrderEvent[] = [];
  const hostRequirements = options.hostRequirements ?? [];
  const [field, workshop] = compileWorkOrderWorkflows(options.layers, {
    hostRequirements,
  });
  let flow: ReturnType<typeof createWorkflowService> | null = null;
  const service: WorkOrderService & SubjectMover = createWorkOrderService(
    data,
    {
      workflow: () => flow as NonNullable<typeof flow>,
      party,
      ...(stock === undefined ? {} : { stock }),
      ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
      hostRequirements,
      ...(options.today === undefined ? {} : { today: options.today }),
      ...(options.repeatWindowDays === undefined
        ? {}
        : { repeatWindowDays: options.repeatWindowDays }),
      ...(options.numbering === undefined
        ? {}
        : { numbering: options.numbering }),
      onEvent: (event) => events.push(event),
    }
  );
  const permissions = createPermissionTable({ admin: ["*"], clerk: [] });
  flow = createWorkflowService(data, {
    workflows: [field, workshop],
    permissions,
    permissionRegistry: mergePermissions(
      WORKFLOW_PERMISSIONS,
      WORK_ORDER_PERMISSIONS
    ),
    ...service.workflowParts,
  });
  const workflow = flow;

  const account = (name: string, currency = "TRY"): string => {
    const contact = party.contacts.save({ kind: "customer", name });
    return party.accounts.ensure(contact.id, currency).id;
  };
  const customer = account("Ayşe Yılmaz");
  const insurer = account("Anadolu Sigorta");
  const workshopType: WorkOrderType = service.saveType({
    code: "BAKIM",
    name: "Periyodik bakım",
  });
  const fieldType: WorkOrderType = service.saveType({
    code: "SAHA",
    name: "Yerinde servis",
    workshop: false,
  });
  const warehouse = ledger.warehouses.save({
    id: null,
    code: "MRK",
    name: "Merkez",
  });

  /** A product card with one variant; answers the variant. */
  const product = (
    code: string,
    extra: Partial<Omit<ProductInput, "code">> = {}
  ): string => {
    const productId = card.products.save(productInput(code, extra));
    const variantId = card.products.get(productId)?.variants[0]?.id as string;
    products.set(variantId, productId);
    return variantId;
  };
  const products = new Map<string, string>();
  /** A lot of a lot-tracked variant's product. */
  const lot = (variantId: string, lotNo: string): string =>
    (ledger as StockService).lots.getOrCreate({
      productId: products.get(variantId) as never,
      lotNo,
    });
  /** A serial number of a serial-tracked variant, received into the warehouse at `cost` lira. */
  const serial = (variantId: string, serialNo: string, cost = 0): string => {
    const id = (ledger as StockService).serials.register({
      variantId: variantId as never,
      serialNo,
    });
    receive(variantId, 1, cost, { serialId: id });
    return id;
  };
  /** A receipt of `count` units at `cost` lira (the ledger, or the memory stock). */
  const receive = (
    variantId: string,
    count: number,
    cost = 0,
    extra: {
      warehouseId?: string;
      lotId?: string | null;
      serialId?: string;
    } = {}
  ): void => {
    const warehouseId = extra.warehouseId ?? warehouse;
    if (kind === "memory") {
      memory.receive(variantId, warehouseId, units(count), lira(cost));
      return;
    }
    ledger?.post(null, [
      {
        variantId,
        warehouseId,
        direction: 1,
        quantity: asQty4(units(count)),
        unitCost: asPrice4(lira(cost)),
        kind: "receipt",
        ...(extra.lotId === undefined ? {} : { lotId: extra.lotId }),
        ...(extra.serialId === undefined ? {} : { serialId: extra.serialId }),
      },
    ] as Parameters<StockService["post"]>[1]);
  };
  /** On hand of a variant in the warehouse (`Qty4`). */
  const onHand = (variantId: string, warehouseId = warehouse): number =>
    kind === "memory"
      ? memory.onHand(variantId, warehouseId)
      : (
          db
            .prepare(
              "SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_balance WHERE variant_id = ? AND warehouse_id = ?"
            )
            .get(variantId, warehouseId) as { q: number }
        ).q;
  /** What the open reservations of a variant hold (`Qty4`). */
  const reserved = (variantId: string): number =>
    (
      db
        .prepare(
          "SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_reservation WHERE variant_id = ? AND released_at IS NULL AND deleted_at IS NULL"
        )
        .get(variantId) as { q: number }
    ).q;
  /** A work order of the workshop type for the customer. */
  const order = (extra: Record<string, unknown> = {}): WorkOrder =>
    service.createWorkOrder({
      typeId: workshopType.id,
      customerAccountId: customer,
      ...extra,
    });
  /** A step of the order's flow by `admin`; answers the order after it. */
  const step = (id: string, transition: string, reason?: string): WorkOrder => {
    workflow.transition("admin", {
      subjectType: WORK_ORDER_TYPE,
      subjectId: id,
      transition,
      ...(reason === undefined ? {} : { reason }),
    });
    return service.getWorkOrder({ id }) as WorkOrder;
  };
  /** `start` from where the order is (open or planned). */
  const startWork = (id: string): WorkOrder => step(id, "start");
  /** The flow's view of an order: its state and its transitions with their blockers. */
  const status = (id: string) =>
    workflow.status("admin", { subjectType: WORK_ORDER_TYPE, subjectId: id });
  /** A part line of a carded variant in the warehouse. */
  const part = (
    workOrderId: string,
    variantId: string,
    count: number,
    extra: Record<string, unknown> = {}
  ) =>
    service.addLine({
      workOrderId,
      kind: "part",
      description: "Parça",
      itemType: "product.variant",
      itemId: variantId,
      warehouseId: warehouse,
      quantity: units(count),
      unitPrice: lira(100),
      vatRate: 2000,
      ...extra,
    });

  return {
    db,
    data,
    party,
    card,
    ledger,
    memory,
    stock,
    service,
    workflow,
    events,
    customer,
    insurer,
    account,
    workshopType,
    fieldType,
    warehouse,
    product,
    lot,
    serial,
    receive,
    onHand,
    reserved,
    order,
    step,
    startWork,
    status,
    part,
    setPolicy: (next: NegativeStockPolicy) => {
      policy = next;
    },
    advance: (milliseconds: number) => {
      time += milliseconds;
    },
    close: () => db.close(),
  };
};

type World = ReturnType<typeof openWorld>;

/** The error a call throws, as a plain record. */
const caught = (
  work: () => unknown
): {
  name?: string;
  code?: string;
  message?: string;
  fields?: { field: string; message: string }[];
  details?: Record<string, unknown>;
} => {
  try {
    work();
  } catch (error) {
    return error as { code?: string };
  }
  throw new Error("expected a refusal");
};

/** The fields a refusal names. */
const fieldsOf = (work: () => unknown): string[] =>
  (caught(work).fields ?? []).map((issue) => issue.field);

export { caught, DAY, fieldsOf, kurus, lira, openWorld, START, units };
export type { World, WorldOptions };
