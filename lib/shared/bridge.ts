import {
  createServiceClient,
  createServiceDispatcher,
} from "@handijitcom/data";
import type { ServiceDispatcher, ServiceInvoke } from "@handijitcom/data";

import type {
  WorkOrderApi,
  WorkOrderClient,
  WorkOrderMethod,
} from "../types/api";
import { reviveWorkOrderError } from "./errors";

/**
 * Every method a page may call, reads first: `@handijitcom/data`'s service bridge answers these
 * and nothing else. `rebuildTotals` and `workflowParts` are not here: only the data process
 * uses them.
 */
const WORK_ORDER_METHODS: readonly WorkOrderMethod[] = [
  "listTypes",
  "getType",
  "getWorkOrder",
  "listWorkOrders",
  "listChildren",
  "getCoverage",
  "listLines",
  "getLine",
  "lineStock",
  "getTotal",
  "listDeferred",
  "findRepeats",
  "issuedParts",
  "profitability",
  "saveType",
  "removeType",
  "createWorkOrder",
  "createFreeRevisit",
  "updateWorkOrder",
  "removeWorkOrder",
  "saveCoverage",
  "removeCoverage",
  "addLine",
  "updateLine",
  "removeLine",
  "setLineApproval",
  "setDeferredOutcome",
  "moveLine",
  "assignLineSerial",
  "retryReservations",
  "linkRepeat",
  "confirmReturnJob",
];

/** The methods that write: a read-only (expired) program refuses them (PLAN §8.6). */
const WORK_ORDER_WRITE_METHODS: readonly WorkOrderMethod[] =
  WORK_ORDER_METHODS.slice(WORK_ORDER_METHODS.indexOf("saveType"));

const METHOD_SET: ReadonlySet<string> = new Set(WORK_ORDER_METHODS);

/** Whether a value names a method a page may call. */
const isWorkOrderMethod = (value: unknown): value is WorkOrderMethod =>
  typeof value === "string" && METHOD_SET.has(value);

/** The error revivers of the module's client: a `WorkOrderError` comes back as one. */
const WORK_ORDER_ERROR_REVIVERS = {
  WorkOrderError: reviveWorkOrderError,
} as const;

/**
 * The renderer's half of the bridge: `WorkOrderClient` over the program's `invoke`. A refusal
 * comes back as a `WorkOrderError` with its code and fields; a stale `version` as data's
 * `DataError` (`VERSION_CONFLICT`).
 */
const createWorkOrderClient = (invoke: ServiceInvoke): WorkOrderClient =>
  createServiceClient<WorkOrderClient, WorkOrderMethod>({
    methods: WORK_ORDER_METHODS,
    invoke,
    errors: WORK_ORDER_ERROR_REVIVERS,
  });

/**
 * Main's (or the data process's) half: answers a client's calls with the service the host
 * keeps for the call's context (the signed-in user, whose id its data context's `actor` names
 * in the journal). Writes are refused while `readOnly()` is true.
 */
const createWorkOrderDispatcher = (
  serviceFor: (actorId: string) => WorkOrderApi,
  { readOnly }: { readOnly?: () => boolean } = {}
): ServiceDispatcher<string> =>
  createServiceDispatcher<WorkOrderApi, WorkOrderMethod, string>({
    methods: WORK_ORDER_METHODS,
    service: serviceFor,
    writes: WORK_ORDER_WRITE_METHODS,
    ...(readOnly === undefined ? {} : { readOnly }),
  });

export {
  createWorkOrderClient,
  createWorkOrderDispatcher,
  isWorkOrderMethod,
  WORK_ORDER_ERROR_REVIVERS,
  WORK_ORDER_METHODS,
  WORK_ORDER_WRITE_METHODS,
};
