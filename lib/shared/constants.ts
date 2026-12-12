/** The package's short name (ORTAK §2): its tables are `workorder_…`. */
const SHORT_NAME = "workorder";

/** The polymorphic type value of a work order (ORTAK §2, `<short>.<entity>`). */
const WORK_ORDER_TYPE = "workorder.work_order";

/** The polymorphic type value of a work order line: a stock reservation's source. */
const LINE_TYPE = "workorder.line";

/**
 * The core and side states of a work order (the service engine's `workorder` flow, 11 states):
 * `open` → `planned` → `en_route` → `in_progress` → `completed` → `delivered` → `closed`, the
 * side states `awaiting_approval`, `awaiting_parts`, `at_external_service` out of `in_progress`
 * and back, and `cancelled` from any open state. The workshop flow has no `en_route`.
 */
const WORK_ORDER_STATES = [
  "open",
  "planned",
  "en_route",
  "in_progress",
  "awaiting_approval",
  "awaiting_parts",
  "at_external_service",
  "completed",
  "delivered",
  "closed",
  "cancelled",
] as const;

/** The side states: entered from `in_progress` and left back to it. */
const SIDE_STATES = [
  "awaiting_approval",
  "awaiting_parts",
  "at_external_service",
] as const;

/**
 * The states in which a work order is locked: its lines, coverage and fields no longer change.
 * `completed`, `delivered` and `closed` open again only through `reopen` (a manager, with a
 * reason); `cancelled` is final.
 */
const LOCKED_STATES = [
  "completed",
  "delivered",
  "closed",
  "cancelled",
] as const;

/** The transitions of the package's flows, in button order. */
const WORK_ORDER_TRANSITIONS = [
  "plan",
  "set_out",
  "start",
  "await_approval",
  "await_parts",
  "send_external",
  "resume",
  "complete",
  "deliver",
  "close",
  "reopen",
  "cancel",
] as const;

/** The flow of a work order whose type is done at the customer's place (it has `en_route`). */
const FIELD_FLOW = "workorder.field";

/** The flow of a work order whose type is done in the workshop (no `en_route`). */
const WORKSHOP_FLOW = "workorder.workshop";

/** The permission a manager needs to open a completed, delivered or closed work order again. */
const REOPEN_PERMISSION = "workorder.reopen";

/** The requirement a completion checks: no line waits for the customer's approval. */
const NO_PENDING_APPROVAL = "workorder.no_pending_approval";

/** The requirement a completion checks: the intake form's required fields are filled (a hook). */
const REQUIRED_FORM = "workorder.required_form";

/**
 * The kinds of a line (engine specification `is_emri_kalem.tur`): `external_service` is an
 * outside workshop's work charged on to the customer (engine contract E1).
 */
const LINE_KINDS = [
  "labour",
  "part",
  "service",
  "surcharge",
  "external_service",
] as const;

/** A line's approval status (`onay_durumu`). */
const APPROVAL_STATUSES = [
  "not_required",
  "pending",
  "approved",
  "rejected",
  "deferred",
] as const;

/** The approval statuses whose lines count in the total and leave the stock on completion. */
const COUNTED_APPROVALS = ["not_required", "approved"] as const;

/** The approval statuses whose part lines hold a reservation while the order is open. */
const RESERVING_APPROVALS = ["not_required", "pending", "approved"] as const;

/** How soon a deferred line should be done (acil, yakında, izlenecek). */
const DEFER_URGENCIES = ["urgent", "soon", "watch"] as const;

/** What became of a deferred line: still open, moved to another order, or given up. */
const DEFERRED_OUTCOMES = ["open", "moved", "abandoned"] as const;

/**
 * Who pays a work order (the engine's coverage type, K-1): the customer, an insurer, a fleet's
 * parent account, a warranty giver, a service contract, or nobody: a free revisit or the
 * completion of a missing part (`free_revisit`, engine request E1: no payer, every line priced 0,
 * a parent order required).
 */
const COVERAGE_TYPES = [
  "paid",
  "insurance",
  "fleet",
  "warranty",
  "contract",
  "free_revisit",
] as const;

/** The coverage types whose payer account is required. */
const PAYER_REQUIRED = ["insurance", "fleet"] as const;

/** The repeat-fault window's default, in days (engine specification §4). */
const DEFAULT_REPEAT_WINDOW_DAYS = 90;

/** The work order number series' default format. */
const DEFAULT_NUMBERING = { prefix: "IE", width: 6 } as const;

export {
  APPROVAL_STATUSES,
  COUNTED_APPROVALS,
  COVERAGE_TYPES,
  DEFAULT_NUMBERING,
  DEFAULT_REPEAT_WINDOW_DAYS,
  DEFER_URGENCIES,
  DEFERRED_OUTCOMES,
  FIELD_FLOW,
  LINE_KINDS,
  LINE_TYPE,
  LOCKED_STATES,
  NO_PENDING_APPROVAL,
  PAYER_REQUIRED,
  REOPEN_PERMISSION,
  REQUIRED_FORM,
  RESERVING_APPROVALS,
  SHORT_NAME,
  SIDE_STATES,
  WORK_ORDER_STATES,
  WORK_ORDER_TRANSITIONS,
  WORK_ORDER_TYPE,
  WORKSHOP_FLOW,
};
