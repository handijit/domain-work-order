import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  FieldIssue,
  JsonValue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

/**
 * Why a work order operation was refused, in the refusal codes every package shares (ORTAK §10):
 *
 * - `INVALID`: an input to correct (`fields` names each field and what to do).
 * - `NOT_FOUND`: the record does not exist (any more).
 * - `WRONG_STATUS`: the work order's state does not take the change (it is locked, or a state
 *   that cannot be removed).
 * - `BLOCKED`: something stands in the way: lines wait for approval, the intake form is not
 *   filled, orders still use the type, a lot-tracked part is short on completion
 *   (`negative_stock`, as `@handijitcom/domain-stock` says it).
 * - `PERIOD_LOCKED`: the stock may not be dated on the company's day.
 *
 * `details.reason` names the refusal (`WorkOrderRefusal`). A stale `version` is data's
 * `VERSION_CONFLICT`. A serial-tracked stocked line completed without its stock serial is
 * `INVALID` on `serialId` (`serial_required`).
 */
type WorkOrderErrorCode =
  "INVALID" | "NOT_FOUND" | "WRONG_STATUS" | "BLOCKED" | "PERIOD_LOCKED";

/** The refusal behind an error, in its `details.reason`. */
type WorkOrderRefusal =
  | "invalid"
  | "notFound"
  | "locked"
  | "removeState"
  | "typeInUse"
  | "typeFlowInUse"
  | "pendingApprovals"
  | "formIncomplete"
  | "periodLocked"
  | "serial_required"
  | "serial_quantity"
  | "negative_stock";

/** The code of each refusal. */
const WORK_ORDER_REFUSAL_CODES: Readonly<
  Record<WorkOrderRefusal, WorkOrderErrorCode>
> = Object.freeze({
  invalid: "INVALID",
  notFound: "NOT_FOUND",
  locked: "WRONG_STATUS",
  removeState: "WRONG_STATUS",
  typeInUse: "BLOCKED",
  typeFlowInUse: "BLOCKED",
  pendingApprovals: "BLOCKED",
  formIncomplete: "BLOCKED",
  periodLocked: "PERIOD_LOCKED",
  serial_required: "INVALID",
  serial_quantity: "INVALID",
  negative_stock: "BLOCKED",
});

const CODES: ReadonlySet<string> = new Set(
  Object.values(WORK_ORDER_REFUSAL_CODES)
);

/** Whether a value is one of the error codes. */
const isWorkOrderErrorCode = (value: unknown): value is WorkOrderErrorCode =>
  typeof value === "string" && CODES.has(value);

/**
 * A refusal the user can act on: `@handijitcom/data`'s `ServiceError`, so the service bridge
 * carries it across a process with its class, code, fields and details. `message` is the
 * Turkish text shown as it is; `details.reason` names the refusal; `fields` names the inputs to
 * correct. A programmer's mistake (a call from code with the wrong shape) throws `TypeError`.
 */
class WorkOrderError extends ServiceError<WorkOrderErrorCode> {
  constructor(
    message: string,
    code: WorkOrderErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "WorkOrderError";
  }
}

/** True for a `WorkOrderError`, also one from another copy of the package or another process. */
const isWorkOrderError = (value: unknown): value is WorkOrderError =>
  isServiceError(value, "WorkOrderError");

/** A `WorkOrderError` rebuilt from a failure that crossed a process (data's service client). */
const reviveWorkOrderError = (failure: ServiceFailure): WorkOrderError =>
  new WorkOrderError(failure.message, failure.code as WorkOrderErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

/** The error of a refusal: its sentence, its code and `details.reason` beside the given details. */
const workOrderError = (
  reason: WorkOrderRefusal,
  message: string,
  {
    fields,
    details = {},
  }: {
    fields?: readonly FieldIssue[];
    details?: Readonly<Record<string, JsonValue>>;
  } = {}
): WorkOrderError =>
  new WorkOrderError(message, WORK_ORDER_REFUSAL_CODES[reason], {
    ...(fields === undefined ? {} : { fields }),
    details: { reason, ...details },
  });

export type { WorkOrderErrorCode, WorkOrderRefusal };
export {
  isWorkOrderError,
  isWorkOrderErrorCode,
  reviveWorkOrderError,
  WORK_ORDER_REFUSAL_CODES,
  WorkOrderError,
  workOrderError,
};
