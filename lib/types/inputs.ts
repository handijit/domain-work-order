import type {
  ApprovalStatus,
  CoverageType,
  DeferredOutcome,
  DeferUrgency,
  LineKind,
  WorkOrderState,
} from "./model";

/** A work order type to add (no `id`) or change (`id` and `version`). */
type SaveTypeInput = {
  id?: string;
  version?: number;
  code: string;
  name: string;
  stageSet?: string | null;
  formTemplateRef?: string | null;
  defaultDurationMin?: number | null;
  coverageRequired?: boolean;
  workshop?: boolean;
  multiObject?: boolean;
  multiPart?: boolean;
  active?: boolean;
};
/** A coverage record's fields. */
type CoverageInput = {
  type: CoverageType;
  payerAccountId?: string | null;
  capAmount?: number | null;
  deductible?: number | null;
  reference?: string;
  note?: string;
};
/** A work order's fields a user edits. */
type WorkOrderFields = {
  customerAccountId?: string | null;
  locationId?: string | null;
  objectType?: string | null;
  objectId?: string | null;
  parentId?: string | null;
  complaint?: string;
  complaintCategory?: string | null;
  finding?: string;
  workDone?: string;
  note?: string;
  plannedStart?: string | null;
  plannedEnd?: string | null;
};
/** A new work order. */
type CreateWorkOrderInput = WorkOrderFields & {
  typeId: string;
  /** The number; default the next of the series. */
  code?: string;
  /** Default `TRY`. */
  currency?: string;
  originType?: string | null;
  originId?: string | null;
  /** Default the company's today. */
  openedOn?: string;
  /** Required when the type asks for it. */
  coverage?: CoverageInput;
  /** Where an import puts it; default the flow's initial state. */
  state?: WorkOrderState;
  /** The reason the flow's first ledger row keeps. */
  reason?: string;
};
/** A change to a work order's fields. */
type UpdateWorkOrderInput = WorkOrderFields & {
  id: string;
  version: number;
  /** Another type of the same flow (workshop or field): what is done changes, not its steps. */
  typeId?: string;
  currency?: string;
};
/** A coverage record to write (added or replaced; one per order). */
type SaveCoverageInput = CoverageInput & {
  workOrderId: string;
  /** The stored record's version; left out for the first one. */
  version?: number;
};
/** A line's fields. */
type LineFields = {
  description?: string;
  itemType?: string | null;
  itemId?: string | null;
  warehouseId?: string | null;
  quantity?: number;
  unitCode?: string | null;
  unitPrice?: number;
  discountRate?: number;
  vatRate?: number;
  /** `Price4`; refused on a stocked part line (its cost is its issue). */
  unitCost?: number | null;
  serialNo?: string | null;
  employeeId?: string | null;
  coverageIncluded?: boolean;
  /** Default on (a new line); off, the stock never follows the line. */
  deductStock?: boolean;
  partClass?: string | null;
  note?: string;
  sortOrder?: number;
};
/** A new line. */
type AddLineInput = LineFields & {
  workOrderId: string;
  kind: LineKind;
  quantity: number;
  /** Default `not_required`; `deferred` needs `deferUrgency` and `deferUntil`. */
  approvalStatus?: ApprovalStatus;
  deferUrgency?: DeferUrgency;
  deferUntil?: string;
};
/** A change to a line's fields (its approval through `setLineApproval`). */
type UpdateLineInput = LineFields & {
  id: string;
  version: number;
  kind?: LineKind;
};
/** A line's approval (the customer's answer, an advisor's decision). */
type SetApprovalInput = {
  id: string;
  version: number;
  status: ApprovalStatus;
  /** Required for `deferred`. */
  deferUrgency?: DeferUrgency;
  deferUntil?: string;
};
/** A deferred line given up, or brought back to the list. */
type SetDeferredOutcomeInput = {
  id: string;
  version: number;
  outcome: Exclude<DeferredOutcome, "moved">;
};
/** A line moved to another order (a deferred job brought in when the object comes back). */
type MoveLineInput = {
  id: string;
  version: number;
  toWorkOrderId: string;
  /** The new line's approval; default `pending`. */
  approvalStatus?: Exclude<ApprovalStatus, "deferred" | "rejected">;
};
/** The stock serial of a serial-tracked part line (`parts.serial.assign`), or null to clear it. */
type AssignLineSerialInput = {
  id: string;
  version: number;
  serialId: string | null;
};
/**
 * A free revisit opened from an earlier order (`workorder.freeRevisit.create`): the same type,
 * customer, location, object and complaint, the source as its parent, coverage `free_revisit`.
 */
type CreateFreeRevisitInput = {
  sourceId: string;
  /** The slot it is planned for (company wall clock). */
  plannedStart?: string | null;
  plannedEnd?: string | null;
  note?: string;
  /** The reason the flow's first ledger row keeps. */
  reason?: string;
};
/** Which orders `profitability` reads: at most 500 ids; unknown ones are left out. */
type ProfitabilityQuery = {
  workOrderIds: readonly string[];
};
/** A filter of the work order list. */
type WorkOrderQuery = {
  status?: WorkOrderState | readonly WorkOrderState[];
  /** Only orders that are not locked. */
  openOnly?: boolean;
  typeId?: string;
  customerAccountId?: string;
  objectType?: string;
  objectId?: string;
  parentId?: string;
  /** Words, each matching the start of a word of the number, complaint or finding. */
  search?: string;
  /** Opened on or after, on or before (calendar days). */
  openedFrom?: string;
  openedTo?: string;
  /** Default 100, at most 500. */
  limit?: number;
  offset?: number;
};
/** A filter of the deferred-work list. */
type DeferredQuery = {
  customerAccountId?: string;
  objectType?: string;
  objectId?: string;
  /** Lines due on or before this day. */
  dueBy?: string;
  /** Default `open`. */
  outcome?: DeferredOutcome | "all";
  /** One urgency or several; none (or an empty list) is every urgency. */
  urgency?: DeferUrgency | readonly DeferUrgency[];
  limit?: number;
  offset?: number;
};
/** Which lines waiting for stock to try again (after goods arrive). */
type RetryReservationsInput = {
  itemId?: string;
  warehouseId?: string;
};
/** A repeat link to write or clear. */
type LinkRepeatInput = {
  id: string;
  version: number;
  repeatOfId: string | null;
};
/** A return-job confirmation (or its withdrawal). */
type ConfirmReturnJobInput = {
  id: string;
  version: number;
  returnJob: boolean;
};

export type {
  AddLineInput,
  AssignLineSerialInput,
  ConfirmReturnJobInput,
  CoverageInput,
  CreateFreeRevisitInput,
  CreateWorkOrderInput,
  DeferredQuery,
  LineFields,
  LinkRepeatInput,
  MoveLineInput,
  ProfitabilityQuery,
  RetryReservationsInput,
  SaveCoverageInput,
  SaveTypeInput,
  SetApprovalInput,
  SetDeferredOutcomeInput,
  UpdateLineInput,
  UpdateWorkOrderInput,
  WorkOrderFields,
  WorkOrderQuery,
};
