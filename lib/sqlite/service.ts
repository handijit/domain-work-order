import { DataError, searchWords, uniqueKey } from "@handijitcom/data";
import type { FieldIssue, JsonValue, Row } from "@handijitcom/data";
import {
  createSequences,
  createStore,
  createTree,
  readCompany,
} from "@handijitcom/data/sqlite";
import type { DataContext, SqlValue, Store } from "@handijitcom/data/sqlite";
import { asPrice4, asQty4, lineAmount } from "@handijitcom/decimal";
import {
  APPROVAL_STATUSES,
  computeTotal,
  COVERAGE_TYPES,
  DEFAULT_NUMBERING,
  DEFAULT_REPEAT_WINDOW_DAYS,
  DEFER_URGENCIES,
  defaultRepeatKeys,
  FIELD_FLOW,
  isCounted,
  isLocked,
  LINE_KINDS,
  NO_PENDING_APPROVAL,
  PAYER_REQUIRED,
  REQUIRED_FORM,
  WORK_ORDER_STATES,
  WORK_ORDER_TYPE,
  workOrderError,
  WORKSHOP_FLOW,
  withWorkOrderTexts,
} from "@handijitcom/domain-work-order";
import type {
  ApprovalStatus,
  CoverageInput,
  DeferredLine,
  DeferUrgency,
  GuardContext,
  LineStock,
  Page,
  RepeatMatch,
  WorkOrder,
  WorkOrderApi,
  WorkOrderEvent,
  WorkOrderHooks,
  WorkOrderLine,
  WorkOrderListRow,
  WorkOrderParty,
  WorkOrderProfit,
  WorkOrderRequirementCheck,
  WorkOrderState,
  WorkOrderStock,
  WorkOrderTextOverrides,
  WorkOrderTotal,
  WorkOrderType,
} from "@handijitcom/domain-work-order";
import { addDays, daysBetween, instantToZonedTime } from "@handijitcom/date";
import { compareTr } from "@handijitcom/tr";
import { minorUnitOf } from "@handijitcom/tr-codes";
import type {
  RequirementCheck,
  SubjectAdapter,
  TransitionRecord,
  WorkflowEngine,
  WorkflowSubject,
} from "@handijitcom/workflow";

import { assertInput, createChecker } from "./check";
import type { Checker } from "./check";
import { toCoverage, toLine, toTotal, toType, toWorkOrder } from "./rows";
import { createStockRules, isStockCosted, isStocked } from "./stock";
import type { LineIssues, StockLine } from "./stock";
import { WORK_ORDER_TABLES } from "./tables";
import { createSubjectMover } from "./subject-move";
import type { SubjectMover } from "./subject-move";

/** Options of `createWorkOrderService`. */
type WorkOrderServiceOptions = {
  /**
   * The program's flow service (`createWorkflowService`), given late: the flow service takes
   * this service's `workflowParts`, and this service starts each new order's flow.
   */
  workflow: () => Pick<WorkflowEngine, "start">;
  /** `@handijitcom/domain-party`'s store: customers and payers are its accounts. */
  party: WorkOrderParty;
  /** The reservation hook (`@handijitcom/domain-stock`'s service); left out, parts hold no stock. */
  stock?: WorkOrderStock;
  /** The engine's and the sector's rules. */
  hooks?: WorkOrderHooks;
  /**
   * The host's requirements with their checks (engine contract E1): registered with the flow
   * through `workflowParts`; `compileWorkOrderWorkflows` takes the same list.
   */
  hostRequirements?: readonly WorkOrderRequirementCheck[];
  /** The company's today as `YYYY-MM-DD`; default the day of the file's clock in its zone. */
  today?: () => string;
  /** The repeat-fault window in days (a setting); default 90. */
  repeatWindowDays?: () => number;
  /** The work order number series' format; default `IE000001`. */
  numbering?: { prefix?: string; width?: number };
  /** Told after every write, in the same transaction (the engine's event hook). */
  onEvent?: (event: WorkOrderEvent) => void;
  texts?: WorkOrderTextOverrides;
};

/** What a flow step hands the host's `onTransition` hook (`@handijitcom/workflow`'s event). */
type FlowEvent = { record: TransitionRecord; subject: WorkflowSubject };

/** The parts of `createWorkflowService`'s options this package owns. */
type WorkOrderWorkflowParts = {
  subjects: Readonly<Record<string, SubjectAdapter>>;
  requirements: Readonly<Record<string, RequirementCheck>>;
  onTransition: (event: FlowEvent) => void;
};

/** The service: the page's methods and what only the data process uses. */
type WorkOrderService = WorkOrderApi & {
  /** The adapter, requirements and event hook to merge into the flow service's options. */
  workflowParts: WorkOrderWorkflowParts;
  /** Builds `workorder_total` again from the lines (after a sync, or at will). */
  rebuildTotals: (workOrderIds?: readonly string[]) => number;
};

const DEFAULT_LIMIT = 100;
/** One unit in `Qty4`: what a serial number is. */
const ONE_UNIT = 10_000;
const MAX_LIMIT = 500;
const DEFAULT_TIME_ZONE = "Europe/Istanbul";
const TEXT_MAX = 4000;
const LOCKED_SQL = "('completed', 'delivered', 'closed', 'cancelled')";
const URGENCY_ORDER =
  "CASE l.defer_urgency WHEN 'urgent' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END";
const FREE_REVISIT = "free_revisit";
const MAX_PROFIT_IDS = 500;

/**
 * The work order service over the host's `@handijitcom/data` context, after `migrateDataTables`,
 * `migratePartySchema` and `migrateWorkOrderSchema` ran (and `migrateWorkflowSchema` for the
 * flow). Each write runs in one transaction, nested in the caller's when one is open, so a
 * line's reservation, its order's total and the flow's ledger row never part.
 */
const createWorkOrderService = (
  data: DataContext,
  options: WorkOrderServiceOptions
): WorkOrderService & SubjectMover => {
  const { party, stock, hooks = {}, onEvent } = options;
  const texts = withWorkOrderTexts(options.texts);
  const types = createStore(data, WORK_ORDER_TABLES.type);
  const orders = createStore(data, WORK_ORDER_TABLES.workOrder);
  const coverages = createStore(data, WORK_ORDER_TABLES.coverage);
  const lines = createStore(data, WORK_ORDER_TABLES.line);
  const tree = createTree(data.db, {
    table: "workorder_work_order",
    cycleText: texts.fields.parentCycle,
  });
  const numbering = { ...DEFAULT_NUMBERING, ...options.numbering };
  /** A record by id: a call without a text id finds nothing (a refusal, never a raw crash). */
  const find = (store: Store, id: unknown): Row | undefined =>
    typeof id === "string" ? store.get(id) : undefined;
  const text = (value: unknown): string =>
    typeof value === "string" ? value : "";
  const all = <T>(sql: string, ...params: SqlValue[]): T[] =>
    data.db.prepare(sql).all(...params) as T[];
  const one = <T>(sql: string, ...params: SqlValue[]): T | undefined =>
    data.db.prepare(sql).get(...params) as T | undefined;

  const timeZone = (): string =>
    readCompany(data)?.time_zone ?? DEFAULT_TIME_ZONE;
  const today =
    options.today ??
    ((): string =>
      instantToZonedTime(Date.parse(data.now()), { timeZone: timeZone() })
        .date);
  const windowDays =
    options.repeatWindowDays ?? (() => DEFAULT_REPEAT_WINDOW_DAYS);
  const rules =
    stock === undefined ? null : createStockRules(stock, hooks, texts, today);
  const emit = (event: WorkOrderEvent): void => onEvent?.(event);

  // --- Refusals ---------------------------------------------------------------------

  const invalid = (fields: readonly FieldIssue[]): never => {
    throw workOrderError("invalid", texts.errors.INVALID, { fields });
  };
  const checked = (check: Checker): void => {
    if (check.issues.length > 0) invalid(check.issues);
  };
  const notFound = (): never => {
    throw workOrderError("notFound", texts.errors.NOT_FOUND);
  };

  // --- Reading ----------------------------------------------------------------------

  const orderRow = (id: unknown): Row => find(orders, id) ?? notFound();
  const order = (id: unknown): WorkOrder => toWorkOrder(orderRow(id));
  const assertOpen = (workOrder: WorkOrder): void => {
    if (isLocked(workOrder.status))
      throw workOrderError(
        "locked",
        texts.refusals.locked(texts.states[workOrder.status]),
        { details: { state: workOrder.status } }
      );
  };
  const typeOf = (typeId: string): WorkOrderType =>
    toType(types.get(typeId, { deleted: true }) as Row);
  const coverageRow = (workOrderId: string): Row | undefined =>
    coverages.list({ where: "work_order_id = ?", params: [workOrderId] })[0];
  const lineRows = (
    workOrderId: string,
    deleted: "exclude" | "include" = "exclude"
  ): Row[] =>
    lines.list({
      where: "work_order_id = ?",
      params: [workOrderId],
      orderBy: "sort_order, created_at, id",
      deleted,
    });
  const stockLine = (row: Row, currency: string): StockLine => ({
    ...toLine(row, currency),
    deleted: row.deleted_at !== null,
  });
  const liveLines = (workOrder: WorkOrder): WorkOrderLine[] =>
    lineRows(workOrder.id).map((row) => toLine(row, workOrder.currency));
  const lineRow = (id: unknown): Row => find(lines, id) ?? notFound();
  /** Whether an order is a free revisit: its lines price nothing. */
  const isFree = (workOrderId: string): boolean =>
    coverageRow(workOrderId)?.coverage_type === FREE_REVISIT;
  const issuesOf = (workOrderId: string): Map<string, LineIssues> =>
    rules?.issuesOf(workOrderId) ?? new Map();

  // --- Totals -----------------------------------------------------------------------

  const writeTotal = (workOrder: WorkOrder): void => {
    const total = computeTotal(liveLines(workOrder), workOrder.currency);
    data.db
      .prepare(
        `INSERT INTO workorder_total (work_order_id, currency, line_count, labour_net, part_net,
           service_net, surcharge_net, external_service_net, net, vat, gross, covered_net,
           uncovered_net, pending_count, pending_net, deferred_net, rejected_net)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (work_order_id) DO UPDATE SET currency = excluded.currency,
           line_count = excluded.line_count, labour_net = excluded.labour_net,
           part_net = excluded.part_net, service_net = excluded.service_net,
           surcharge_net = excluded.surcharge_net,
           external_service_net = excluded.external_service_net, net = excluded.net, vat = excluded.vat,
           gross = excluded.gross, covered_net = excluded.covered_net,
           uncovered_net = excluded.uncovered_net, pending_count = excluded.pending_count,
           pending_net = excluded.pending_net, deferred_net = excluded.deferred_net,
           rejected_net = excluded.rejected_net`
      )
      .run(
        workOrder.id,
        total.currency,
        total.lineCount,
        total.labourNet,
        total.partNet,
        total.serviceNet,
        total.surchargeNet,
        total.externalServiceNet,
        total.net,
        total.vat,
        total.gross,
        total.coveredNet,
        total.uncoveredNet,
        total.pendingCount,
        total.pendingNet,
        total.deferredNet,
        total.rejectedNet
      );
  };

  // --- Stock ------------------------------------------------------------------------

  const syncLine = (row: Row, workOrder: WorkOrder): void => {
    if (rules === null) return;
    const issues = issuesOf(workOrder.id).get(row.id as string) ?? new Map();
    rules.syncLine(stockLine(row, workOrder.currency), workOrder, issues);
  };
  const syncOrder = (workOrder: WorkOrder): void => {
    if (rules === null) return;
    const issued = issuesOf(workOrder.id);
    for (const row of lineRows(workOrder.id))
      rules.syncLine(
        stockLine(row, workOrder.currency),
        workOrder,
        issued.get(row.id as string) ?? new Map()
      );
  };
  /**
   * Records on each live line what a completion makes it cost the stock without an issue: a
   * counted carded part with "Stoktan düş" off takes the variant's weighted average cost now, the
   * same basis its issue would have left at; every other line (and every line on a cancellation)
   * holds none.
   */
  const recordStockCosts = (
    workOrder: WorkOrder,
    rows: readonly Row[],
    mode: "complete" | "cancel"
  ): void => {
    if (stock?.averageCost === undefined) return;
    for (const row of rows) {
      if (row.deleted_at !== null) continue;
      const line = toLine(row, workOrder.currency);
      const cost =
        mode === "complete" &&
        isStockCosted(line) &&
        isCounted(line.approvalStatus)
          ? stock.averageCost(line.itemId)
          : null;
      if (cost !== line.stockCost)
        lines.update(line.id, line.version, { stock_cost: cost });
    }
  };
  // Every line, removed ones too: a line removed, or turned from a part into labour, after a
  // reopening still has its issue to give back.
  const settle = (workOrder: WorkOrder, mode: "complete" | "cancel"): void => {
    const rows = lineRows(workOrder.id, "include");
    rules?.settle(
      workOrder,
      rows.map((row) => stockLine(row, workOrder.currency)),
      mode
    );
    recordStockCosts(workOrder, rows, mode);
  };

  // --- Guards -----------------------------------------------------------------------

  const pendingCount = (workOrderId: string): number =>
    (
      one<{ n: number }>(
        `SELECT count(*) AS n FROM workorder_line
         WHERE work_order_id = ? AND approval_status = 'pending' AND deleted_at IS NULL`,
        workOrderId
      ) as { n: number }
    ).n;
  const guardContext = (workOrder: WorkOrder): GuardContext => ({
    workOrder,
    lines: liveLines(workOrder),
  });
  /** Refuses the completion of an order while lines wait for approval or the form is empty. */
  const assertCompletable = (workOrder: WorkOrder): void => {
    const pending = pendingCount(workOrder.id);
    if (pending > 0)
      throw workOrderError(
        "pendingApprovals",
        texts.refusals.pendingApprovals(pending),
        { details: { count: pending } }
      );
    const form = hooks.requiredForm?.(guardContext(workOrder)) ?? true;
    if (form !== true) throw workOrderError("formIncomplete", form);
  };

  // --- The flow's adapter -------------------------------------------------------------

  const subjectOf = (row: Row): WorkflowSubject => {
    const workOrder = toWorkOrder(row);
    const type = typeOf(workOrder.typeId);
    const total = getTotal({ workOrderId: workOrder.id }) as WorkOrderTotal;
    const values: Record<string, JsonValue> = {
      complaint: workOrder.complaint,
      complaint_category: workOrder.complaintCategory,
      finding: workOrder.finding,
      work_done: workOrder.workDone,
      type_code: type.code,
      coverage_type:
        (coverageRow(workOrder.id)?.coverage_type as string | undefined) ??
        null,
      pending_approvals: pendingCount(workOrder.id),
      net: total.net,
      line_count: total.lineCount,
    };
    return {
      id: workOrder.id,
      state: workOrder.status,
      stage: workOrder.stage,
      version: workOrder.version,
      values,
      workflow: type.workshop ? WORKSHOP_FLOW : FIELD_FLOW,
      stageSet: type.stageSet,
    };
  };

  const adapter: SubjectAdapter = {
    read: (id) => {
      const row = find(orders, id);
      return row === undefined ? null : subjectOf(row);
    },
    write: ({ id, version, state, stage }) => {
      const before = order(id);
      const to = state as WorkOrderState;
      const entering = to !== before.status;
      // Whatever transition leads there (a sector's or the user's too), a completion keeps the
      // package's rules.
      if (entering && to === "completed") assertCompletable(before);
      const after = toWorkOrder(
        orders.update(id, version, {
          status: to,
          stage,
          ...(entering && to === "completed" ? { completed_on: today() } : {}),
        })
      );
      if (!entering) return;
      if (to === "completed") settle(after, "complete");
      else if (to === "cancelled") settle(after, "cancel");
      else if (isLocked(before.status)) syncOrder(after);
    },
  };

  const requirements: Record<string, RequirementCheck> = {
    [NO_PENDING_APPROVAL]: ({ subjectId }) => {
      const pending = pendingCount(subjectId);
      return pending === 0 || texts.refusals.pendingApprovals(pending);
    },
    [REQUIRED_FORM]: ({ subjectId }) =>
      hooks.requiredForm?.(guardContext(order(subjectId))) ?? true,
  };
  for (const { key, check } of options.hostRequirements ?? []) {
    if (Object.hasOwn(requirements, key))
      throw new TypeError(
        `workorder: requirement "${key}" is the package's own or given twice`
      );
    requirements[key] = ({ subjectId, transition, actorId, params }) =>
      check({
        ...guardContext(order(subjectId)),
        transition,
        actorId,
        params,
      });
  }

  const onTransition = ({ record }: FlowEvent): void => {
    const workOrder = order(record.subjectId);
    emit({
      type: "workorder.work_order.transitioned",
      workOrderId: workOrder.id,
      code: workOrder.code,
      typeId: workOrder.typeId,
      customerAccountId: workOrder.customerAccountId,
      objectType: workOrder.objectType,
      objectId: workOrder.objectId,
      from: record.fromState as WorkOrderState | null,
      to: record.toState as WorkOrderState,
      fromStage: record.fromStage,
      toStage: record.toStage,
      transition: record.transition,
      actorId: record.actorId,
      reason: record.reason,
      occurredAt: record.occurredAt,
    });
  };

  // --- Checks shared by the writes ------------------------------------------------------

  const checkAccount = (
    check: Checker,
    field: string,
    id: string | null | undefined
  ): void => {
    if (typeof id === "string" && party.accounts.get(id) === null)
      check.add(field, texts.fields.accountMissing);
  };

  const readCoverage = (
    check: Checker,
    input: CoverageInput,
    prefix: string
  ):
    | {
        coverage_type: string;
        payer_account_id: string | null;
        cap_amount: number | null;
        deductible: number | null;
        reference: string;
        note: string;
      }
    | undefined => {
    const before = check.issues.length;
    const coverageType = check.choice(
      `${prefix}type`,
      input.type,
      COVERAGE_TYPES
    );
    if (coverageType === undefined && input.type === undefined)
      check.add(`${prefix}type`, texts.fields.required);
    const payer = check.optionalId(
      `${prefix}payerAccountId`,
      input.payerAccountId
    );
    checkAccount(check, `${prefix}payerAccountId`, payer);
    if (
      coverageType !== undefined &&
      (PAYER_REQUIRED as readonly string[]).includes(coverageType) &&
      (payer === null || input.payerAccountId === undefined)
    )
      check.add(`${prefix}payerAccountId`, texts.fields.payerRequired);
    const cap = check.optionalWhole(`${prefix}capAmount`, input.capAmount, 0);
    const deductible = check.optionalWhole(
      `${prefix}deductible`,
      input.deductible,
      0
    );
    if (coverageType === FREE_REVISIT)
      for (const [field, value] of [
        ["payerAccountId", input.payerAccountId],
        ["capAmount", input.capAmount],
        ["deductible", input.deductible],
      ] as const)
        if (value !== undefined && value !== null)
          check.add(`${prefix}${field}`, texts.fields.freeRevisitPayer);
    const reference = check.text(`${prefix}reference`, input.reference, 100);
    const note = check.text(`${prefix}note`, input.note, TEXT_MAX);
    if (check.issues.length > before || coverageType === undefined)
      return undefined;
    return {
      coverage_type: coverageType,
      payer_account_id: payer ?? null,
      cap_amount: cap ?? null,
      deductible: deductible ?? null,
      reference: reference ?? "",
      note: note ?? "",
    };
  };

  /**
   * A location names a live address of the customer's card: checked when the location or the
   * customer changes (an unknown id is a field to correct, never the file's foreign key).
   */
  const checkLocation = (
    check: Checker,
    customerId: string | null,
    locationId: string | null
  ): void => {
    if (locationId === null) return;
    const address = party.addresses.get(locationId);
    if (address === null) {
      check.add("locationId", texts.fields.locationMissing);
      return;
    }
    const account = customerId === null ? null : party.accounts.get(customerId);
    if (account !== null && account.contactId !== address.contactId)
      check.add("locationId", texts.fields.locationForeign);
  };

  /** The fields of a work order a user edits, read into columns (only the given ones). */
  const readFields = (
    check: Checker,
    input: Record<string, unknown>,
    before: WorkOrder | null
  ): Record<string, unknown> => {
    const selfId = before?.id ?? null;
    const patch: Record<string, unknown> = {};
    const customer = check.optionalId(
      "customerAccountId",
      input.customerAccountId
    );
    checkAccount(check, "customerAccountId", customer);
    if (customer !== undefined) patch.customer_account_id = customer;
    const location = check.optionalId("locationId", input.locationId);
    if (location !== undefined) patch.location_id = location;
    if (location !== undefined || customer !== undefined)
      checkLocation(
        check,
        customer === undefined ? (before?.customerAccountId ?? null) : customer,
        location === undefined ? (before?.locationId ?? null) : location
      );
    const object = check.pair(
      "objectType",
      "objectId",
      input.objectType,
      input.objectId
    );
    if (object !== undefined) {
      patch.object_type = object.type;
      patch.object_id = object.id;
    }
    const parent = check.optionalId("parentId", input.parentId);
    if (typeof parent === "string") {
      if (find(orders, parent) === undefined)
        check.add("parentId", texts.fields.parentMissing);
      else if (selfId !== null && tree.wouldCycle(selfId, parent))
        check.add("parentId", texts.fields.parentCycle);
    }
    if (parent !== undefined) patch.parent_id = parent;
    for (const [field, column] of [
      ["complaint", "complaint"],
      ["finding", "finding"],
      ["workDone", "work_done"],
      ["note", "note"],
    ] as const) {
      const value = check.text(field, input[field], TEXT_MAX);
      if (value !== undefined) patch[column] = value;
    }
    const category = check.optionalText(
      "complaintCategory",
      input.complaintCategory,
      100
    );
    if (category !== undefined) patch.complaint_category = category;
    const start = check.optionalWallTime("plannedStart", input.plannedStart);
    if (start !== undefined) patch.planned_start = start;
    const end = check.optionalWallTime("plannedEnd", input.plannedEnd);
    if (end !== undefined) patch.planned_end = end;
    return patch;
  };

  const checkPlan = (check: Checker, row: Record<string, unknown>): void => {
    const start = row.planned_start;
    const end = row.planned_end;
    if (typeof start === "string" && typeof end === "string" && end < start)
      check.add("plannedEnd", texts.fields.plannedOrder);
  };

  // --- Types ------------------------------------------------------------------------

  const saveType = (input: Parameters<WorkOrderApi["saveType"]>[0]) =>
    data.transaction(() => {
      assertInput("saveType", input);
      const check = createChecker(texts);
      const existing =
        input.id === undefined ? null : (find(types, input.id) ?? notFound());
      const code = check.code("code", input.code);
      const name = check.text("name", input.name, 200);
      if (name === undefined || name.trim() === "")
        check.add("name", texts.fields.required);
      const stageSet = check.optionalText("stageSet", input.stageSet, 64);
      const form = check.optionalText(
        "formTemplateRef",
        input.formTemplateRef,
        100
      );
      const duration = check.optionalWhole(
        "defaultDurationMin",
        input.defaultDurationMin,
        0
      );
      const flags: Record<string, boolean | undefined> = {
        coverage_required: check.flag(
          "coverageRequired",
          input.coverageRequired
        ),
        workshop: check.flag("workshop", input.workshop),
        multi_object: check.flag("multiObject", input.multiObject),
        multi_part: check.flag("multiPart", input.multiPart),
        active: check.flag("active", input.active),
      };
      if (code !== undefined) {
        const taken = one<{ id: string }>(
          "SELECT id FROM workorder_type WHERE code_key = ? AND deleted_at IS NULL AND id IS NOT ?",
          uniqueKey(code),
          (existing?.id as string | undefined) ?? null
        );
        if (taken !== undefined)
          check.add("code", texts.fields.codeTaken(code));
      }
      checked(check);
      const values: Record<string, unknown> = {
        code,
        code_key: uniqueKey(code as string),
        name: (name as string).trim(),
        ...(stageSet === undefined ? {} : { stage_set: stageSet }),
        ...(form === undefined ? {} : { form_template_ref: form }),
        ...(duration === undefined ? {} : { default_duration_min: duration }),
      };
      for (const [column, value] of Object.entries(flags))
        if (value !== undefined) values[column] = value;
      if (existing === null) {
        const row = types.insert({
          stage_set: null,
          form_template_ref: null,
          default_duration_min: null,
          coverage_required: false,
          workshop: true,
          multi_object: false,
          multi_part: false,
          active: true,
          ...values,
        });
        return toType(row);
      }
      const before = toType(existing);
      const flowChanged =
        (flags.workshop !== undefined && flags.workshop !== before.workshop) ||
        (stageSet !== undefined && stageSet !== before.stageSet);
      if (flowChanged) {
        const open = (
          one<{ n: number }>(
            `SELECT count(*) AS n FROM workorder_work_order WHERE type_id = ?
             AND deleted_at IS NULL AND status NOT IN ('closed', 'cancelled')`,
            before.id
          ) as { n: number }
        ).n;
        if (open > 0)
          throw workOrderError(
            "typeFlowInUse",
            texts.refusals.typeFlowInUse(open),
            {
              details: { count: open },
            }
          );
      }
      return toType(types.update(before.id, input.version as number, values));
    });

  const removeType = (input: Parameters<WorkOrderApi["removeType"]>[0]) =>
    data.transaction(() => {
      assertInput("removeType", input);
      if (find(types, input.id) === undefined) notFound();
      const used = (
        one<{ n: number }>(
          "SELECT count(*) AS n FROM workorder_work_order WHERE type_id = ? AND deleted_at IS NULL",
          input.id
        ) as { n: number }
      ).n;
      if (used > 0)
        throw workOrderError("typeInUse", texts.refusals.typeInUse(used), {
          details: { count: used },
        });
      types.remove(input.id, input.version);
    });

  // --- Work orders ------------------------------------------------------------------

  const createWorkOrder = (
    input: Parameters<WorkOrderApi["createWorkOrder"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("createWorkOrder", input);
      const check = createChecker(texts);
      const typeId = check.id("typeId", input.typeId);
      if (input.typeId === undefined)
        check.add("typeId", texts.fields.required);
      const type = typeId === undefined ? undefined : find(types, typeId);
      if (typeId !== undefined && type === undefined)
        check.add("typeId", texts.fields.typeMissing);
      else if (type !== undefined && type.active !== 1)
        check.add("typeId", texts.fields.typeInactive);
      const fields = readFields(check, input, null);
      const code =
        input.code === undefined ? undefined : check.code("code", input.code);
      const currency = check.currency("currency", input.currency) ?? "TRY";
      const origin = check.pair(
        "originType",
        "originId",
        input.originType,
        input.originId
      );
      const openedOn = check.day("openedOn", input.openedOn);
      const state = check.choice("state", input.state, WORK_ORDER_STATES);
      const reason = check.text("reason", input.reason, 300);
      const coverage =
        input.coverage === undefined
          ? undefined
          : readCoverage(check, input.coverage, "coverage.");
      if (type?.coverage_required === 1 && input.coverage === undefined)
        check.add("coverage", texts.fields.coverageRequired);
      if (
        coverage?.coverage_type === FREE_REVISIT &&
        (fields.parent_id ?? null) === null
      )
        check.add("parentId", texts.fields.freeRevisitParent);
      const row = {
        complaint: "",
        finding: "",
        work_done: "",
        note: "",
        ...fields,
      };
      checkPlan(check, row);
      if (code !== undefined) {
        const taken = one<{ id: string }>(
          "SELECT id FROM workorder_work_order WHERE code_key = ? AND deleted_at IS NULL",
          uniqueKey(code)
        );
        if (taken !== undefined)
          check.add("code", texts.fields.codeTaken(code));
      }
      checked(check);
      const number =
        code ??
        createSequences(data).next("workorder.work_order", numbering).text;
      const inserted = orders.insert({
        parent_id: null,
        customer_account_id: null,
        location_id: null,
        object_type: null,
        object_id: null,
        complaint_category: null,
        planned_start: null,
        planned_end: null,
        ...row,
        code: number,
        code_key: uniqueKey(number),
        type_id: typeId,
        origin_type: origin?.type ?? null,
        origin_id: origin?.id ?? null,
        status: state ?? "open",
        stage: null,
        currency,
        opened_on: openedOn ?? today(),
        completed_on: null,
        repeat_of_id: null,
        return_job: false,
        return_confirmed_at: null,
      });
      const id = inserted.id as string;
      if (coverage !== undefined)
        coverages.insert({ ...coverage, work_order_id: id, currency });
      writeTotal(toWorkOrder(inserted));
      options.workflow().start(data.actor(), {
        subjectType: WORK_ORDER_TYPE,
        subjectId: id,
        ...(reason === undefined ? {} : { reason }),
      });
      emit({
        type: "workorder.work_order.saved",
        workOrderId: id,
        created: true,
      });
      return order(id);
    });

  const createFreeRevisit = (
    input: Parameters<WorkOrderApi["createFreeRevisit"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("createFreeRevisit", input);
      const check = createChecker(texts);
      const sourceId = check.id("sourceId", input.sourceId);
      if (input.sourceId === undefined)
        check.add("sourceId", texts.fields.required);
      checked(check);
      const source = order(sourceId);
      if (source.status === "cancelled")
        invalid([
          { field: "sourceId", message: texts.fields.freeRevisitSource },
        ]);
      const { plannedStart, plannedEnd, note, reason } = input;
      return createWorkOrder({
        typeId: source.typeId,
        currency: source.currency,
        parentId: source.id,
        customerAccountId: source.customerAccountId,
        locationId: source.locationId,
        objectType: source.objectType,
        objectId: source.objectId,
        complaint: source.complaint,
        complaintCategory: source.complaintCategory,
        coverage: { type: FREE_REVISIT },
        ...(plannedStart === undefined ? {} : { plannedStart }),
        ...(plannedEnd === undefined ? {} : { plannedEnd }),
        ...(note === undefined ? {} : { note }),
        ...(reason === undefined ? {} : { reason }),
      });
    });

  const updateWorkOrder = (
    input: Parameters<WorkOrderApi["updateWorkOrder"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("updateWorkOrder", input);
      const before = order(input.id);
      assertOpen(before);
      const check = createChecker(texts);
      const patch = readFields(check, input, before);
      if (patch.parent_id === null && isFree(before.id))
        check.add("parentId", texts.fields.freeRevisitParent);
      const currency = check.currency("currency", input.currency);
      if (currency !== undefined && currency !== before.currency) {
        if (lineRows(before.id).length > 0)
          check.add("currency", texts.fields.currencyInUse);
        patch.currency = currency;
      }
      const typeId = check.id("typeId", input.typeId);
      if (typeId !== undefined && typeId !== before.typeId) {
        const row = find(types, typeId);
        const type = row === undefined ? null : toType(row);
        const stands = typeOf(before.typeId);
        if (type === null) check.add("typeId", texts.fields.typeMissing);
        else if (!type.active) check.add("typeId", texts.fields.typeInactive);
        else if (type.workshop !== stands.workshop)
          check.add("typeId", texts.fields.typeFlow);
        else if (type.coverageRequired && coverageRow(before.id) === undefined)
          check.add("typeId", texts.fields.coverageRequired);
        else if (type.stageSet !== stands.stageSet) patch.stage = null;
        patch.type_id = typeId;
      }
      checkPlan(check, {
        planned_start: before.plannedStart,
        planned_end: before.plannedEnd,
        ...patch,
      });
      checked(check);
      const after = toWorkOrder(orders.update(before.id, input.version, patch));
      if (after.currency !== before.currency) {
        const cover = coverageRow(after.id);
        if (cover !== undefined)
          coverages.update(cover.id as string, cover.version as number, {
            currency: after.currency,
          });
        writeTotal(after);
      }
      emit({
        type: "workorder.work_order.saved",
        workOrderId: after.id,
        created: false,
      });
      return after;
    });

  const removeWorkOrder = (
    input: Parameters<WorkOrderApi["removeWorkOrder"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("removeWorkOrder", input);
      const before = order(input.id);
      if (before.status !== "open" && before.status !== "cancelled")
        throw workOrderError(
          "removeState",
          texts.refusals.removeState(texts.states[before.status]),
          { details: { state: before.status } }
        );
      if (before.version !== input.version)
        throw new DataError(data.texts.versionConflict, "VERSION_CONFLICT", {
          details: { currentVersion: before.version },
        });
      for (const row of lineRows(before.id))
        syncLine(lines.remove(row.id as string, row.version as number), before);
      const cover = coverageRow(before.id);
      if (cover !== undefined)
        coverages.remove(cover.id as string, cover.version as number);
      orders.remove(before.id, input.version);
      data.db
        .prepare("DELETE FROM workorder_total WHERE work_order_id = ?")
        .run(before.id);
    });

  // --- Coverage ---------------------------------------------------------------------

  const saveCoverage = (input: Parameters<WorkOrderApi["saveCoverage"]>[0]) =>
    data.transaction(() => {
      assertInput("saveCoverage", input);
      const workOrder = order(input.workOrderId);
      assertOpen(workOrder);
      const check = createChecker(texts);
      const values = readCoverage(check, input, "");
      if (values?.coverage_type === FREE_REVISIT) {
        if (workOrder.parentId === null)
          check.add("type", texts.fields.freeRevisitParent);
        if (
          lineRows(workOrder.id).some((row) => (row.unit_price as number) > 0)
        )
          check.add("type", texts.fields.freeRevisitPrice);
      }
      checked(check);
      const existing = coverageRow(workOrder.id);
      const row =
        existing === undefined
          ? coverages.insert({
              ...values,
              work_order_id: workOrder.id,
              currency: workOrder.currency,
            })
          : coverages.update(existing.id as string, input.version as number, {
              ...values,
            });
      return toCoverage(row);
    });

  const removeCoverage = (
    input: Parameters<WorkOrderApi["removeCoverage"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("removeCoverage", input);
      const row = find(coverages, input.id) ?? notFound();
      const workOrder = order(row.work_order_id as string);
      assertOpen(workOrder);
      if (typeOf(workOrder.typeId).coverageRequired)
        invalid([
          { field: "coverage", message: texts.fields.coverageRequired },
        ]);
      coverages.remove(input.id, input.version);
    });

  // --- Lines ------------------------------------------------------------------------

  /** A line's fields read into columns (only the given ones). */
  const readLine = (
    check: Checker,
    input: Record<string, unknown>
  ): Record<string, unknown> => {
    const patch: Record<string, unknown> = {};
    const description = check.text("description", input.description, 1000);
    if (description !== undefined) patch.description = description;
    const item = check.pair("itemType", "itemId", input.itemType, input.itemId);
    if (item !== undefined) {
      patch.item_type = item.type;
      patch.item_id = item.id;
    }
    const warehouse = check.optionalId("warehouseId", input.warehouseId);
    if (warehouse !== undefined) patch.warehouse_id = warehouse;
    const quantity = check.whole("quantity", input.quantity, 1);
    if (quantity !== undefined) patch.quantity = quantity;
    const unit = check.optionalText("unitCode", input.unitCode, 16);
    if (unit !== undefined) patch.unit_code = unit;
    const price = check.whole("unitPrice", input.unitPrice, 0);
    if (price !== undefined) patch.unit_price = price;
    const discount = check.rate("discountRate", input.discountRate);
    if (discount !== undefined) patch.discount_rate = discount;
    const vat = check.rate("vatRate", input.vatRate);
    if (vat !== undefined) patch.vat_rate = vat;
    const cost = check.optionalWhole("unitCost", input.unitCost, 0);
    if (cost !== undefined) patch.unit_cost = cost;
    const serial = check.optionalText("serialNo", input.serialNo, 100);
    if (serial !== undefined) patch.serial_no = serial;
    const employee = check.optionalId("employeeId", input.employeeId);
    if (employee !== undefined) patch.employee_id = employee;
    const covered = check.flag("coverageIncluded", input.coverageIncluded);
    if (covered !== undefined) patch.coverage_included = covered;
    const deduct = check.flag("deductStock", input.deductStock);
    if (deduct !== undefined) patch.deduct_stock = deduct;
    const partClass = check.optionalText("partClass", input.partClass, 40);
    if (partClass !== undefined) patch.part_class = partClass;
    const note = check.text("note", input.note, TEXT_MAX);
    if (note !== undefined) patch.note = note;
    const sort = check.whole("sortOrder", input.sortOrder, 0);
    if (sort !== undefined) patch.sort_order = sort;
    return patch;
  };

  /** A serial number is one physical unit: a line that carries one has quantity 1 (two units, two lines). */
  const assertOneUnit = (quantity: number): void => {
    if (quantity !== ONE_UNIT)
      throw workOrderError("serial_quantity", texts.fields.serialQuantity, {
        fields: [{ field: "quantity", message: texts.fields.serialQuantity }],
        details: { quantity },
      });
  };

  /** Whether a row's "Stoktan düş" is on (stored `1`, or `true` in a patch). */
  const deducts = (row: Record<string, unknown>): boolean =>
    row.deduct_stock === 1 || row.deduct_stock === true;

  /**
   * Whether the stock follows a line's row (a part with a card, a warehouse and "Stoktan düş"
   * on) and a hook is set.
   */
  const isStockedRow = (row: Record<string, unknown>): boolean =>
    stock !== undefined &&
    isStocked({
      kind: row.kind as WorkOrderLine["kind"],
      itemId: row.item_id as string | null,
      warehouseId: row.warehouse_id as string | null,
      deductStock: deducts(row),
    });

  /**
   * A stocked part needs its warehouse: the given one, the hook's, else a refusal. A line with
   * "Stoktan düş" off needs none.
   */
  const settleWarehouse = (
    check: Checker,
    row: Record<string, unknown>,
    workOrder: WorkOrder
  ): void => {
    if (
      stock === undefined ||
      row.kind !== "part" ||
      row.item_id === null ||
      row.warehouse_id !== null ||
      !deducts(row)
    )
      return;
    const fallback = hooks.defaultWarehouse?.(workOrder) ?? null;
    if (fallback === null)
      check.add("warehouseId", texts.fields.warehouseRequired);
    else row.warehouse_id = fallback;
  };

  /**
   * A line's money rules: a free revisit's lines price nothing; a stocked part's cost is its
   * issue, so a unit cost given for one is refused and one left from before is cleared.
   */
  const settleMoney = (
    check: Checker,
    row: Record<string, unknown>,
    workOrder: WorkOrder,
    costGiven: boolean
  ): void => {
    if (isStockedRow(row) && row.unit_cost !== null) {
      if (costGiven) check.add("unitCost", texts.fields.costStocked);
      else row.unit_cost = null;
    }
    if ((row.unit_price as number) > 0 && isFree(workOrder.id))
      check.add("unitPrice", texts.fields.freeRevisitPrice);
  };

  /** The deferral columns of an approval, or a refusal of what does not fit it. */
  const readDeferral = (
    check: Checker,
    status: ApprovalStatus | undefined,
    urgency: unknown,
    until: unknown
  ): Record<string, unknown> => {
    const readUrgency = check.choice("deferUrgency", urgency, DEFER_URGENCIES);
    const readUntil = check.day("deferUntil", until);
    if (status === undefined) return {};
    if (status === "deferred") {
      if (urgency === undefined || until === undefined)
        check.add("deferUrgency", texts.fields.deferRequired);
      return {
        defer_urgency: readUrgency ?? null,
        defer_until: readUntil ?? null,
        deferred_outcome: "open",
      };
    }
    if (urgency !== undefined || until !== undefined)
      check.add("deferUrgency", texts.fields.deferOnly);
    return { defer_urgency: null, defer_until: null, deferred_outcome: null };
  };

  const afterLineWrite = (row: Row, workOrder: WorkOrder): WorkOrderLine => {
    syncLine(row, workOrder);
    writeTotal(workOrder);
    emit({
      type: "workorder.line.saved",
      workOrderId: workOrder.id,
      lineId: row.id as string,
    });
    return toLine(row, workOrder.currency);
  };

  const assertNotMoved = (row: Row): void => {
    if (row.deferred_outcome === "moved")
      invalid([{ field: "id", message: texts.fields.moved }]);
  };

  const nextSort = (workOrderId: string): number =>
    (
      one<{ n: number | null }>(
        "SELECT max(sort_order) AS n FROM workorder_line WHERE work_order_id = ? AND deleted_at IS NULL",
        workOrderId
      ) as { n: number | null }
    ).n ?? -1;

  const addLine = (input: Parameters<WorkOrderApi["addLine"]>[0]) =>
    data.transaction(() => {
      assertInput("addLine", input);
      const workOrder = order(input.workOrderId);
      assertOpen(workOrder);
      const check = createChecker(texts);
      const kind = check.choice("kind", input.kind, LINE_KINDS);
      if (input.kind === undefined) check.add("kind", texts.fields.required);
      if (input.quantity === undefined)
        check.add("quantity", texts.fields.required);
      const fields = readLine(check, input);
      const status =
        check.choice(
          "approvalStatus",
          input.approvalStatus,
          APPROVAL_STATUSES
        ) ?? (input.approvalStatus === undefined ? "not_required" : undefined);
      const deferral = readDeferral(
        check,
        status,
        input.deferUrgency,
        input.deferUntil
      );
      const row: Record<string, unknown> = {
        description: "",
        item_type: null,
        item_id: null,
        warehouse_id: null,
        unit_code: null,
        unit_price: 0,
        discount_rate: 0,
        vat_rate: 0,
        unit_cost: null,
        stock_cost: null,
        serial_no: null,
        serial_id: null,
        employee_id: null,
        coverage_included: true,
        deduct_stock: true,
        part_class: null,
        note: "",
        sort_order: nextSort(workOrder.id) + 1,
        defer_urgency: null,
        defer_until: null,
        deferred_outcome: null,
        moved_to_line_id: null,
        ...fields,
        ...deferral,
        work_order_id: workOrder.id,
        kind,
        approval_status: status,
      };
      settleWarehouse(check, row, workOrder);
      settleMoney(check, row, workOrder, input.unitCost !== undefined);
      checked(check);
      return afterLineWrite(lines.insert(row), workOrder);
    });

  const updateLine = (input: Parameters<WorkOrderApi["updateLine"]>[0]) =>
    data.transaction(() => {
      assertInput("updateLine", input);
      const before = lineRow(input.id);
      const workOrder = order(before.work_order_id as string);
      assertOpen(workOrder);
      assertNotMoved(before);
      const check = createChecker(texts);
      if (
        (input as Record<string, unknown>).approvalStatus !== undefined ||
        (input as Record<string, unknown>).deferUrgency !== undefined ||
        (input as Record<string, unknown>).deferUntil !== undefined
      )
        check.add("approvalStatus", texts.fields.approvalViaSet);
      const patch = readLine(check, input);
      const kind = check.choice("kind", input.kind, LINE_KINDS);
      if (kind !== undefined) patch.kind = kind;
      const merged: Record<string, unknown> = { ...before, ...patch };
      settleWarehouse(check, merged, workOrder);
      // What the rules settled is written, also when it equals the stored value: a warehouse the
      // input clears and the hook gives back stays on the line.
      if (
        "warehouse_id" in patch ||
        merged.warehouse_id !== before.warehouse_id
      )
        patch.warehouse_id = merged.warehouse_id;
      settleMoney(check, merged, workOrder, input.unitCost !== undefined);
      if (merged.unit_cost !== before.unit_cost)
        patch.unit_cost = merged.unit_cost;
      // A stock serial belongs to its product card: another card, or a line the stock no longer
      // follows, lets it go.
      if (
        before.serial_id !== null &&
        (merged.item_id !== before.item_id || !isStockedRow(merged))
      )
        patch.serial_id = null;
      checked(check);
      if (("serial_id" in patch ? patch.serial_id : before.serial_id) !== null)
        assertOneUnit(merged.quantity as number);
      return afterLineWrite(
        lines.update(before.id as string, input.version, patch),
        workOrder
      );
    });

  const removeLine = (input: Parameters<WorkOrderApi["removeLine"]>[0]) =>
    data.transaction(() => {
      assertInput("removeLine", input);
      const before = lineRow(input.id);
      const workOrder = order(before.work_order_id as string);
      assertOpen(workOrder);
      assertNotMoved(before);
      const removed = lines.remove(before.id as string, input.version);
      syncLine(removed, workOrder);
      writeTotal(workOrder);
    });

  const setLineApproval = (
    input: Parameters<WorkOrderApi["setLineApproval"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("setLineApproval", input);
      const before = lineRow(input.id);
      const workOrder = order(before.work_order_id as string);
      assertOpen(workOrder);
      assertNotMoved(before);
      const check = createChecker(texts);
      const status = check.choice("status", input.status, APPROVAL_STATUSES);
      if (input.status === undefined)
        check.add("status", texts.fields.required);
      const deferral = readDeferral(
        check,
        status,
        input.deferUrgency,
        input.deferUntil
      );
      checked(check);
      return afterLineWrite(
        lines.update(before.id as string, input.version, {
          approval_status: status,
          ...deferral,
        }),
        workOrder
      );
    });

  const setDeferredOutcome = (
    input: Parameters<WorkOrderApi["setDeferredOutcome"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("setDeferredOutcome", input);
      const before = lineRow(input.id);
      assertNotMoved(before);
      const check = createChecker(texts);
      if (before.approval_status !== "deferred")
        check.add("id", texts.fields.notDeferred);
      const outcome = check.choice("outcome", input.outcome, [
        "open",
        "abandoned",
      ] as const);
      if (input.outcome === undefined)
        check.add("outcome", texts.fields.required);
      checked(check);
      // The deferred list outlives its order: a closed order's deferred line is given up or
      // brought back without reopening it (its total and stock do not change).
      const row = lines.update(before.id as string, input.version, {
        deferred_outcome: outcome,
      });
      return toLine(row, order(row.work_order_id as string).currency);
    });

  const moveLine = (input: Parameters<WorkOrderApi["moveLine"]>[0]) =>
    data.transaction(() => {
      assertInput("moveLine", input);
      const before = lineRow(input.id);
      const from = order(before.work_order_id as string);
      const check = createChecker(texts);
      const deferred = before.approval_status === "deferred";
      const fromLine = stockLine(before, from.currency);
      if (deferred) {
        if (before.deferred_outcome !== "open")
          check.add("id", texts.fields.movedLine);
      } else if (before.approval_status === "rejected")
        check.add("id", texts.fields.movedLine);
      else {
        assertOpen(from);
        const issued = issuesOf(from.id).get(fromLine.id);
        if (
          issued !== undefined &&
          [...issued.values()].some((e) => e.net !== 0)
        )
          check.add("id", texts.fields.moveIssued);
      }
      const targetId = check.id("toWorkOrderId", input.toWorkOrderId);
      const status =
        check.choice("approvalStatus", input.approvalStatus, [
          "not_required",
          "pending",
          "approved",
        ] as const) ?? "pending";
      checked(check);
      if (targetId === undefined)
        return invalid([
          { field: "toWorkOrderId", message: texts.fields.required },
        ]);
      const to = order(targetId);
      assertOpen(to);
      if (to.id === from.id)
        invalid([{ field: "toWorkOrderId", message: texts.fields.moveTarget }]);
      if (to.currency !== from.currency)
        invalid([
          { field: "toWorkOrderId", message: texts.fields.moveCurrency },
        ]);
      if ((before.unit_price as number) > 0 && isFree(to.id))
        invalid([
          { field: "toWorkOrderId", message: texts.fields.freeRevisitPrice },
        ]);
      const created = lines.insert({
        work_order_id: to.id,
        sort_order: nextSort(to.id) + 1,
        kind: before.kind,
        description: before.description,
        item_type: before.item_type,
        item_id: before.item_id,
        warehouse_id: before.warehouse_id,
        quantity: before.quantity,
        unit_code: before.unit_code,
        unit_price: before.unit_price,
        discount_rate: before.discount_rate,
        vat_rate: before.vat_rate,
        unit_cost: before.unit_cost,
        stock_cost: null,
        serial_no: before.serial_no,
        serial_id: before.serial_id,
        employee_id: null,
        coverage_included: true,
        deduct_stock: deducts(before),
        part_class: before.part_class,
        approval_status: status,
        defer_urgency: null,
        defer_until: null,
        deferred_outcome: null,
        moved_to_line_id: null,
        note: before.note,
      });
      const moved = lines.update(before.id as string, input.version, {
        moved_to_line_id: created.id,
        ...(deferred ? { deferred_outcome: "moved" } : {}),
      });
      if (!deferred) lines.remove(moved.id as string, moved.version as number);
      if (rules?.transfer(fromLine, stockLine(created, to.currency)) !== true)
        syncLine(created, to);
      if (!deferred) writeTotal(from);
      writeTotal(to);
      emit({
        type: "workorder.line.saved",
        workOrderId: to.id,
        lineId: created.id as string,
      });
      return toLine(created, to.currency);
    });

  const assignLineSerial = (
    input: Parameters<WorkOrderApi["assignLineSerial"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("assignLineSerial", input);
      const before = lineRow(input.id);
      const workOrder = order(before.work_order_id as string);
      assertOpen(workOrder);
      assertNotMoved(before);
      const check = createChecker(texts);
      const serialId = check.optionalId("serialId", input.serialId);
      if (input.serialId === undefined)
        check.add("serialId", texts.fields.required);
      else if (typeof serialId === "string") {
        const serial = stock?.serials?.get(serialId);
        if (!isStockedRow(before))
          check.add("serialId", texts.fields.serialStocked);
        else if (
          serial === null ||
          (serial !== undefined && serial.variantId !== before.item_id)
        )
          check.add("serialId", texts.fields.serialOther);
      }
      checked(check);
      if (serialId !== null) assertOneUnit(before.quantity as number);
      return afterLineWrite(
        lines.update(before.id as string, input.version, {
          serial_id: serialId,
        }),
        workOrder
      );
    });

  const retryReservations = (
    input: Parameters<WorkOrderApi["retryReservations"]>[0] = {}
  ) =>
    data.transaction(() => {
      assertInput("retryReservations", input);
      if (rules === null) return 0;
      const conditions = [
        "l.deleted_at IS NULL",
        "w.deleted_at IS NULL",
        "l.kind = 'part'",
        "l.item_id IS NOT NULL",
        "l.warehouse_id IS NOT NULL",
        "l.deduct_stock = 1",
        "l.approval_status IN ('not_required', 'pending', 'approved')",
        `w.status NOT IN ${LOCKED_SQL}`,
      ];
      const params: SqlValue[] = [];
      if (input.itemId !== undefined) {
        conditions.push("l.item_id = ?");
        params.push(input.itemId);
      }
      if (input.warehouseId !== undefined) {
        conditions.push("l.warehouse_id = ?");
        params.push(input.warehouseId);
      }
      const candidates = all<Row>(
        `SELECT l.* FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
         WHERE ${conditions.join(" AND ")} ORDER BY l.created_at, l.id`,
        ...params
      );
      const cache = new Map<
        string,
        { order: WorkOrder; issued: Map<string, LineIssues> }
      >();
      let reserved = 0;
      for (const row of candidates) {
        const id = row.work_order_id as string;
        let entry = cache.get(id);
        if (entry === undefined) {
          entry = { order: order(id), issued: issuesOf(id) };
          cache.set(id, entry);
        }
        const issues = entry.issued.get(row.id as string) ?? new Map();
        const line = stockLine(row, entry.order.currency);
        if (!(rules.lineStock(line, entry.order, issues) as LineStock).toOrder)
          continue;
        rules.syncLine(line, entry.order, issues);
        if (
          (rules.lineStock(line, entry.order, issues) as LineStock).reserved > 0
        )
          reserved += 1;
      }
      return reserved;
    });

  // --- Repeats ----------------------------------------------------------------------

  const keysOf = (workOrder: WorkOrder): Set<string> => {
    const context = guardContext(workOrder);
    return new Set(
      hooks.repeatKeys?.(context) ??
        defaultRepeatKeys({
          complaintCategory: workOrder.complaintCategory,
          lines: context.lines,
        })
    );
  };

  const findRepeats = ({ id }: { id: string }): readonly RepeatMatch[] => {
    const workOrder = order(id);
    if (workOrder.objectType === null || workOrder.objectId === null) return [];
    const keys = keysOf(workOrder);
    if (keys.size === 0) return [];
    const from = addDays(workOrder.openedOn, -windowDays());
    return all<Row>(
      `SELECT * FROM workorder_work_order
       WHERE object_type = ? AND object_id = ? AND id <> ? AND deleted_at IS NULL
         AND status <> 'cancelled' AND completed_on IS NOT NULL
         AND completed_on >= ? AND completed_on <= ?
       ORDER BY completed_on DESC, created_at DESC`,
      workOrder.objectType,
      workOrder.objectId,
      workOrder.id,
      from,
      workOrder.openedOn
    ).flatMap((row) => {
      const earlier = toWorkOrder(row);
      const shared = [...keysOf(earlier)].filter((key) => keys.has(key));
      return shared.length === 0
        ? []
        : [
            {
              workOrderId: earlier.id,
              code: earlier.code,
              completedOn: earlier.completedOn as string,
              days: daysBetween(
                earlier.completedOn as string,
                workOrder.openedOn
              ),
              keys: shared,
            },
          ];
    });
  };

  const linkRepeat = (input: Parameters<WorkOrderApi["linkRepeat"]>[0]) =>
    data.transaction(() => {
      assertInput("linkRepeat", input);
      const workOrder = order(input.id);
      assertOpen(workOrder);
      const check = createChecker(texts);
      const target = check.optionalId("repeatOfId", input.repeatOfId);
      if (typeof target === "string") {
        const earlier = find(orders, target);
        if (target === workOrder.id)
          check.add("repeatOfId", texts.fields.repeatSelf);
        else if (earlier === undefined)
          check.add("repeatOfId", texts.fields.repeatMissing);
        else if (
          workOrder.objectId === null ||
          earlier.object_type !== workOrder.objectType ||
          earlier.object_id !== workOrder.objectId
        )
          check.add("repeatOfId", texts.fields.repeatObject);
      }
      checked(check);
      return toWorkOrder(
        orders.update(
          workOrder.id,
          input.version,
          target === null || target === undefined
            ? {
                repeat_of_id: null,
                return_job: false,
                return_confirmed_at: null,
              }
            : { repeat_of_id: target }
        )
      );
    });

  const confirmReturnJob = (
    input: Parameters<WorkOrderApi["confirmReturnJob"]>[0]
  ) =>
    data.transaction(() => {
      assertInput("confirmReturnJob", input);
      const workOrder = order(input.id);
      assertOpen(workOrder);
      const check = createChecker(texts);
      const flag = check.flag("returnJob", input.returnJob);
      if (flag === undefined && input.returnJob === undefined)
        check.add("returnJob", texts.fields.required);
      if (flag === true && workOrder.repeatOfId === null)
        check.add("returnJob", texts.fields.returnWithoutRepeat);
      checked(check);
      return toWorkOrder(
        orders.update(workOrder.id, input.version, {
          return_job: flag,
          return_confirmed_at: flag === true ? data.now() : null,
        })
      );
    });

  // --- Reads ------------------------------------------------------------------------

  const listWorkOrders = (
    input: Parameters<WorkOrderApi["listWorkOrders"]>[0] = {}
  ): Page<WorkOrderListRow> => {
    assertInput("listWorkOrders", input);
    const conditions = ["w.deleted_at IS NULL"];
    const params: SqlValue[] = [];
    const statuses =
      input.status === undefined
        ? []
        : typeof input.status === "string"
          ? [input.status]
          : [...input.status];
    if (statuses.length > 0) {
      conditions.push(`w.status IN (${statuses.map(() => "?").join(", ")})`);
      params.push(...statuses);
    }
    if (input.openOnly === true)
      conditions.push(`w.status NOT IN ${LOCKED_SQL}`);
    for (const [key, column] of [
      ["typeId", "type_id"],
      ["customerAccountId", "customer_account_id"],
      ["objectType", "object_type"],
      ["objectId", "object_id"],
      ["parentId", "parent_id"],
    ] as const) {
      const value = input[key];
      if (value !== undefined) {
        conditions.push(`w.${column} = ?`);
        params.push(value);
      }
    }
    if (input.openedFrom !== undefined) {
      conditions.push("w.opened_on >= ?");
      params.push(input.openedFrom);
    }
    if (input.openedTo !== undefined) {
      conditions.push("w.opened_on <= ?");
      params.push(input.openedTo);
    }
    for (const word of searchWords(input.search ?? "")) {
      conditions.push("(' ' || w.search) LIKE ?");
      params.push(`% ${word}%`);
    }
    const where = conditions.join(" AND ");
    const limit = Math.min(
      Math.max(input.limit ?? DEFAULT_LIMIT, 1),
      MAX_LIMIT
    );
    const offset = Math.max(input.offset ?? 0, 0);
    const rows = all<Row>(
      `SELECT w.*, t.name AS type_name, COALESCE(s.net, 0) AS total_net,
         COALESCE(s.gross, 0) AS total_gross
       FROM workorder_work_order w
       JOIN workorder_type t ON t.id = w.type_id
       LEFT JOIN workorder_total s ON s.work_order_id = w.id
       WHERE ${where} ORDER BY w.opened_on DESC, w.created_at DESC, w.id DESC
       LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset
    );
    const total = (
      one<{ n: number }>(
        `SELECT count(*) AS n FROM workorder_work_order w WHERE ${where}`,
        ...params
      ) as { n: number }
    ).n;
    return {
      rows: rows.map((row) => ({
        ...toWorkOrder(row),
        typeName: row.type_name as string,
        net: row.total_net as number,
        gross: row.total_gross as number,
      })),
      total,
    };
  };

  /** The deferred list's urgency filter: one value or several, each a known urgency. */
  const readUrgencies = (value: unknown): readonly DeferUrgency[] => {
    if (value === undefined) return [];
    const check = createChecker(texts);
    const values = Array.isArray(value) ? value : [value];
    const read = values.map((one) =>
      check.choice("urgency", one, DEFER_URGENCIES)
    );
    checked(check);
    return [...new Set(read as DeferUrgency[])];
  };

  const listDeferred = (
    input: Parameters<WorkOrderApi["listDeferred"]>[0] = {}
  ): Page<DeferredLine> => {
    assertInput("listDeferred", input);
    const conditions = [
      "l.deleted_at IS NULL",
      "w.deleted_at IS NULL",
      "l.approval_status = 'deferred'",
    ];
    const params: SqlValue[] = [];
    const outcome = input.outcome ?? "open";
    if (outcome !== "all") {
      conditions.push("l.deferred_outcome = ?");
      params.push(outcome);
    }
    for (const [key, column] of [
      ["customerAccountId", "customer_account_id"],
      ["objectType", "object_type"],
      ["objectId", "object_id"],
    ] as const) {
      const value = input[key];
      if (value !== undefined) {
        conditions.push(`w.${column} = ?`);
        params.push(value);
      }
    }
    if (input.dueBy !== undefined) {
      conditions.push("l.defer_until <= ?");
      params.push(input.dueBy);
    }
    const urgencies = readUrgencies(input.urgency);
    if (urgencies.length > 0) {
      conditions.push(
        `l.defer_urgency IN (${urgencies.map(() => "?").join(", ")})`
      );
      params.push(...urgencies);
    }
    const where = conditions.join(" AND ");
    const limit = Math.min(
      Math.max(input.limit ?? DEFAULT_LIMIT, 1),
      MAX_LIMIT
    );
    const offset = Math.max(input.offset ?? 0, 0);
    const rows = all<Row>(
      `SELECT l.*, w.code AS wo_code, w.currency AS wo_currency,
         w.customer_account_id AS wo_customer, w.object_type AS wo_object_type,
         w.object_id AS wo_object_id
       FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
       WHERE ${where} ORDER BY ${URGENCY_ORDER}, l.defer_until, l.created_at, l.id
       LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset
    );
    const total = (
      one<{ n: number }>(
        `SELECT count(*) AS n FROM workorder_line l
         JOIN workorder_work_order w ON w.id = l.work_order_id WHERE ${where}`,
        ...params
      ) as { n: number }
    ).n;
    return {
      rows: rows.map((row) => ({
        ...toLine(row, row.wo_currency as string),
        workOrderCode: row.wo_code as string,
        customerAccountId: row.wo_customer as string | null,
        objectType: row.wo_object_type as string | null,
        objectId: row.wo_object_id as string | null,
      })),
      total,
    };
  };

  /** One order's earnings against its costs (engine `workorder.profitability`). */
  const profitOf = (workOrder: WorkOrder): WorkOrderProfit => {
    const minorDigits = minorUnitOf(workOrder.currency);
    const sums = {
      net: 0,
      partCost: 0,
      materialCost: 0,
      labourCost: 0,
      serviceCost: 0,
      externalServiceCost: 0,
    };
    let uncostedLines = 0;
    for (const line of liveLines(workOrder)) {
      if (!isCounted(line.approvalStatus)) continue;
      sums.net += line.net;
      if (stock !== undefined && isStocked(line)) continue;
      // "Stoktan düş" off: what the part would have left the stock at, like an issue (none
      // before the completion, like an issue), unless the line names a unit cost of its own.
      if (
        stock?.averageCost !== undefined &&
        isStockCosted(line) &&
        line.unitCost === null
      ) {
        if (line.stockCost !== null)
          sums.partCost += lineAmount(
            asQty4(line.quantity),
            asPrice4(line.stockCost)
          );
        continue;
      }
      if (line.unitCost === null) {
        uncostedLines += 1;
        continue;
      }
      const cost = lineAmount(asQty4(line.quantity), asPrice4(line.unitCost), {
        minorDigits,
      });
      if (line.kind === "part") sums.materialCost += cost;
      else if (line.kind === "labour") sums.labourCost += cost;
      else if (line.kind === "external_service")
        sums.externalServiceCost += cost;
      else sums.serviceCost += cost;
    }
    for (const part of rules?.issuedParts(workOrder.id) ?? [])
      sums.partCost += part.cost;
    const mixed = workOrder.currency !== "TRY" && sums.partCost !== 0;
    const cost = mixed
      ? null
      : sums.partCost +
        sums.materialCost +
        sums.labourCost +
        sums.serviceCost +
        sums.externalServiceCost;
    return {
      workOrderId: workOrder.id,
      code: workOrder.code,
      currency: workOrder.currency,
      ...sums,
      cost,
      margin: cost === null ? null : sums.net - cost,
      uncostedLines,
    };
  };

  const profitability = (
    input: Parameters<WorkOrderApi["profitability"]>[0]
  ): readonly WorkOrderProfit[] => {
    assertInput("profitability", input);
    const ids: unknown = input.workOrderIds;
    if (!Array.isArray(ids) || ids.length > MAX_PROFIT_IDS)
      throw new TypeError(
        `workorder: profitability takes a list of at most ${String(MAX_PROFIT_IDS)} ids`
      );
    return [...new Set(ids)].flatMap((id) => {
      const row = find(orders, id);
      return row === undefined ? [] : [profitOf(toWorkOrder(row))];
    });
  };

  const getTotal = ({
    workOrderId,
  }: {
    workOrderId: string;
  }): WorkOrderTotal | null => {
    const row = one<Row>(
      "SELECT * FROM workorder_total WHERE work_order_id = ?",
      text(workOrderId)
    );
    if (row !== undefined) return toTotal(row);
    const found = find(orders, workOrderId);
    if (found === undefined) return null;
    // Not built yet on this computer (a row that came with a sync): worked out, not written.
    const workOrder = toWorkOrder(found);
    const total: Partial<ReturnType<typeof computeTotal>> = computeTotal(
      liveLines(workOrder),
      workOrder.currency
    );
    delete total.vatByRate;
    return { workOrderId, ...(total as Omit<WorkOrderTotal, "workOrderId">) };
  };

  const rebuildTotals = (workOrderIds?: readonly string[]): number =>
    data.transaction(() => {
      const ids =
        workOrderIds ??
        all<{ id: string }>(
          "SELECT id FROM workorder_work_order WHERE deleted_at IS NULL"
        ).map((row) => row.id);
      if (workOrderIds === undefined)
        data.db.exec("DELETE FROM workorder_total");
      let count = 0;
      for (const id of ids) {
        const row = find(orders, id);
        if (row === undefined) {
          data.db
            .prepare("DELETE FROM workorder_total WHERE work_order_id = ?")
            .run(id);
          continue;
        }
        writeTotal(toWorkOrder(row));
        count += 1;
      }
      return count;
    });

  const service: WorkOrderService = {
    listTypes: (input = {}) => {
      assertInput("listTypes", input);
      // Turkish alphabetical order (ORTAK §6), not SQLite's byte order.
      return types
        .list(input.activeOnly === true ? { where: "active = 1" } : {})
        .map(toType)
        .sort((a, b) => compareTr(a.name, b.name) || compareTr(a.code, b.code));
    },
    getType: ({ id }) => {
      const row = find(types, id);
      return row === undefined ? null : toType(row);
    },
    getWorkOrder: ({ id }) => {
      const row = find(orders, id);
      return row === undefined ? null : toWorkOrder(row);
    },
    listWorkOrders,
    listChildren: ({ id }) =>
      orders
        .list({
          where: "parent_id = ?",
          params: [text(id)],
          orderBy: "opened_on, created_at",
        })
        .map(toWorkOrder),
    getCoverage: ({ workOrderId }) => {
      const row = coverageRow(text(workOrderId));
      return row === undefined ? null : toCoverage(row);
    },
    listLines: ({ workOrderId }) => {
      const workOrder = order(workOrderId);
      const issued = issuesOf(workOrderId);
      return lineRows(workOrderId).map((row) => {
        const line = stockLine(row, workOrder.currency);
        return {
          ...toLine(row, workOrder.currency),
          stock:
            rules?.lineStock(
              line,
              workOrder,
              issued.get(line.id) ?? new Map()
            ) ?? null,
        };
      });
    },
    getLine: ({ id }) => {
      const row = find(lines, id);
      return row === undefined
        ? null
        : toLine(row, order(row.work_order_id as string).currency);
    },
    lineStock: ({ id }) => {
      const row = find(lines, id);
      if (row === undefined || rules === null) return null;
      const workOrder = order(row.work_order_id as string);
      return rules.lineStock(
        stockLine(row, workOrder.currency),
        workOrder,
        issuesOf(workOrder.id).get(id) ?? new Map()
      );
    },
    getTotal,
    listDeferred,
    findRepeats,
    issuedParts: ({ workOrderId }) =>
      rules?.issuedParts(order(workOrderId).id) ?? [],
    profitability,
    saveType,
    removeType,
    createWorkOrder,
    createFreeRevisit,
    updateWorkOrder,
    removeWorkOrder,
    saveCoverage,
    removeCoverage,
    addLine,
    updateLine,
    removeLine,
    setLineApproval,
    setDeferredOutcome,
    moveLine,
    assignLineSerial,
    retryReservations,
    linkRepeat,
    confirmReturnJob,
    workflowParts: {
      subjects: { [WORK_ORDER_TYPE]: adapter },
      requirements,
      onTransition,
    },
    rebuildTotals,
  };
  return { ...service, ...createSubjectMover(data) };
};

export type {
  WorkOrderService,
  WorkOrderServiceOptions,
  WorkOrderWorkflowParts,
};
export { createWorkOrderService };
