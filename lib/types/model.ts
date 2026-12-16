import type {
  APPROVAL_STATUSES,
  COVERAGE_TYPES,
  DEFER_URGENCIES,
  DEFERRED_OUTCOMES,
  LINE_KINDS,
  WORK_ORDER_STATES,
} from "../shared/constants";

/** A core or side state of a work order (`open`, `in_progress`, `completed` …). */
type WorkOrderState = (typeof WORK_ORDER_STATES)[number];
/** A line's kind. */
type LineKind = (typeof LINE_KINDS)[number];
/** A line's approval status. */
type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
/** How soon a deferred line should be done. */
type DeferUrgency = (typeof DEFER_URGENCIES)[number];
/** What became of a deferred line. */
type DeferredOutcome = (typeof DEFERRED_OUTCOMES)[number];
/** Who pays a work order. */
type CoverageType = (typeof COVERAGE_TYPES)[number];
/** A work order type (`is_emri_turu`): its flow, stage set and intake form. */
type WorkOrderType = {
  id: string;
  version: number;
  code: string;
  name: string;
  /** The `@handijitcom/workflow` stage set its orders follow (a sector's or the user's), or null. */
  stageSet: string | null;
  /** The intake form template (`@handijitcom/domain-dynamic-form`'s), or null. */
  formTemplateRef: string | null;
  /** How long an order of the type usually takes, in minutes. */
  defaultDurationMin: number | null;
  /** Whether an order of the type needs a coverage record from its start. */
  coverageRequired: boolean;
  /** Done in the workshop: its orders follow the flow without `en_route`. */
  workshop: boolean;
  /** One visit, many objects (a building's hundred extinguishers). */
  multiObject: boolean;
  /** One order, many parts (five carpets in one order). */
  multiPart: boolean;
  active: boolean;
  updatedAt: string;
};
/** A work order (`is_emri`); its total is derived (`WorkOrderTotal`), its history the ledger's. */
type WorkOrder = {
  id: string;
  version: number;
  /** The number shown to people (`no`). */
  code: string;
  typeId: string;
  /** The order it belongs to (a survey's installation, a first visit's repeat), or null. */
  parentId: string | null;
  /** The customer's `@handijitcom/domain-party` account (`party.account`), or null. */
  customerAccountId: string | null;
  /** The customer's address (`party_contact_address`), for work at the customer's place. */
  locationId: string | null;
  /** The object worked on (`asset.object` of `@handijitcom/domain-asset`), polymorphic. */
  objectType: string | null;
  objectId: string | null;
  /** What it came from (a request, an appointment, a contract visit), polymorphic. */
  originType: string | null;
  originId: string | null;
  /** The flow's state and stage, written through the flow only. */
  status: WorkOrderState;
  stage: string | null;
  /** The currency of its lines and coverage (`TRY`). */
  currency: string;
  complaint: string;
  /** The sector's complaint category: a repeat-fault match key. */
  complaintCategory: string | null;
  finding: string;
  workDone: string;
  note: string;
  /** Planned start and end on the company's wall clock (`YYYY-MM-DDTHH:MM`). */
  plannedStart: string | null;
  plannedEnd: string | null;
  /** The company's day it was opened. */
  openedOn: string;
  /** The company's day it was last completed; null until then. */
  completedOn: string | null;
  /** The earlier order of the same object this one repeats (a repeat fault), or null. */
  repeatOfId: string | null;
  /** Confirmed as a return job (the earlier job's fault): commission takes it off. */
  returnJob: boolean;
  /** When the return job was confirmed (the commission period's moment); null otherwise. */
  returnConfirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
/** Who pays a work order and up to how much (`workorder_coverage`, one per order). */
type WorkOrderCoverage = {
  id: string;
  version: number;
  workOrderId: string;
  type: CoverageType;
  /** The payer's account (an insurer, a fleet's parent); null for paid: the customer pays. */
  payerAccountId: string | null;
  /** The cap (insurance: the approved amount), net of VAT, in `currency`'s minor unit. */
  capAmount: number | null;
  /** The deductible the owner pays, net of VAT. */
  deductible: number | null;
  currency: string;
  /** The insurer's file or the contract's reference. */
  reference: string;
  note: string;
  updatedAt: string;
};
/** A line of a work order (`is_emri_kalem`). */
type WorkOrderLine = {
  id: string;
  version: number;
  workOrderId: string;
  sortOrder: number;
  kind: LineKind;
  description: string;
  /** The product card (a stock variant for a part, a service card for labour), polymorphic. */
  itemType: string | null;
  itemId: string | null;
  /** The `@handijitcom/domain-stock` warehouse a part comes out of. */
  warehouseId: string | null;
  /** `Qty4`, in the item's base unit (labour: hours). */
  quantity: number;
  /** A unit code (GİB's: `C62`, `HUR`), shown only. */
  unitCode: string | null;
  /** `Price4`, net of VAT, in the order's currency. */
  unitPrice: number;
  /** `Pct2`. */
  discountRate: number;
  /** `Pct2`. */
  vatRate: number;
  /**
   * `Price4`, what one unit costs the company (an outside workshop's bill, a free-text part's
   * purchase price): profitability only. Null when unknown, always null on a stocked part line
   * (`deductStock` on), whose cost is its issue at the weighted average cost.
   */
  unitCost: number | null;
  /**
   * `Price4`, lira: the weighted average cost a carded part line with "Stoktan düş" off would
   * have left the stock at, recorded when the order completes (the stock hook's `averageCost`)
   * and cleared on a cancellation. Null before then and on every other line. Profitability counts
   * it in `partCost`, like an issue; never shown.
   */
  stockCost: number | null;
  /** The serial number of the part fitted (`parts.serial.assign`), shown and printed only. */
  serialNo: string | null;
  /**
   * The stock's serial number (`@handijitcom/domain-stock`'s serial id) of a serial-tracked
   * stocked part, set by `assignLineSerial` (`parts.serial.assign`); its issue carries it. Null
   * until then, and on any other line (a customer's own part keeps `serialNo` only). A line
   * with one has quantity 1: a serial number is one physical unit.
   */
  serialId: string | null;
  /** The employee who did the work (labour; `@handijitcom/domain-employee`'s). */
  employeeId: string | null;
  /** Inside the coverage (the insurer pays it); off: the customer's own request. */
  coverageIncluded: boolean;
  /**
   * "Stoktan düş": on (the default), a carded part reserves and is issued on completion; off,
   * the stock never follows the line (no reservation, issue or `toOrder`). Its amount counts
   * the same either way.
   */
  deductStock: boolean;
  /** The part's class (OEM, equivalent, used), shown only. */
  partClass: string | null;
  approvalStatus: ApprovalStatus;
  deferUrgency: DeferUrgency | null;
  /** The day the deferred work should be brought up again. */
  deferUntil: string | null;
  deferredOutcome: DeferredOutcome | null;
  /** The line it was moved to (another order's). */
  movedToLineId: string | null;
  note: string;
  /** Net of VAT, after the discount: `round(qty × price)` less its discount (minor unit). */
  net: number;
  createdAt: string;
  updatedAt: string;
};
/** A part line's stock: what it holds, what left the stock for it, whether it waits for stock. */
type LineStock = {
  /** `Qty4` held by its open reservation. */
  reserved: number;
  /** `Qty4` issued for it, net of returns. */
  issued: number;
  /** Waits for stock (`Sipariş edilecek`): it should hold a reservation but the stock is short. */
  toOrder: boolean;
};
/** A line with its stock (null for a line that is not a stocked part, or without stock). */
type WorkOrderLineView = WorkOrderLine & {
  stock: LineStock | null;
};
/**
 * A work order's derived total (`workorder_total`): only lines whose approval is `not_required`
 * or `approved` count; amounts net of VAT in the order's currency, VAT per rate.
 */
type WorkOrderTotal = {
  workOrderId: string;
  currency: string;
  /** Live lines. */
  lineCount: number;
  labourNet: number;
  partNet: number;
  serviceNet: number;
  surchargeNet: number;
  externalServiceNet: number;
  /** The counted lines' net. */
  net: number;
  /** VAT of the counted lines, rounded once per rate. */
  vat: number;
  /** `net + vat`. */
  gross: number;
  /** Counted lines inside the coverage, and outside it. */
  coveredNet: number;
  uncoveredNet: number;
  pendingCount: number;
  pendingNet: number;
  deferredNet: number;
  rejectedNet: number;
};
/** A VAT rate's share of a total. */
type VatShare = {
  rate: number;
  base: number;
  vat: number;
};
/** A total with its VAT per rate (`computeTotal`). */
type ComputedTotal = Omit<WorkOrderTotal, "workOrderId"> & {
  vatByRate: readonly VatShare[];
};
/** A deferred line as the deferred-work list shows it. */
type DeferredLine = WorkOrderLine & {
  workOrderCode: string;
  customerAccountId: string | null;
  objectType: string | null;
  objectId: string | null;
};
/** An earlier order a work order may repeat. */
type RepeatMatch = {
  workOrderId: string;
  code: string;
  completedOn: string;
  /** Days from its completion to the new order's opening. */
  days: number;
  /** The match keys both orders share (`category:…`, `item:…`). */
  keys: readonly string[];
};
/** What left the stock for a part line, and at what cost (profitability). */
type IssuedPart = {
  lineId: string;
  itemId: string;
  warehouseId: string;
  /** `Qty4`, net of returns. */
  quantity: number;
  /** In lira kuruş, at the weighted average cost of each movement. */
  cost: number;
};
/**
 * What a work order earned and cost (`profitability`): the counted lines' net against their
 * cost. Amounts in the order currency's minor unit, except `partCost`, the stock's valuation in
 * lira kuruş.
 */
type WorkOrderProfit = {
  workOrderId: string;
  code: string;
  currency: string;
  /** The counted (`not_required`, `approved`) lines' net of VAT: the approved amount. */
  net: number;
  /**
   * What left the stock for the order's parts at the weighted average cost, net of returns, and
   * what counted carded part lines with "Stoktan düş" off would have left it at (`stockCost`).
   */
  partCost: number;
  /**
   * The unit cost of counted part lines the stock does not follow (free-text, no stock hook, or
   * "Stoktan düş" off with a `unitCost` of its own).
   */
  materialCost: number;
  labourCost: number;
  /** The unit cost of counted service and surcharge lines. */
  serviceCost: number;
  externalServiceCost: number;
  /** The sum of the five costs; null for an order in another currency whose parts left the stock in lira. */
  cost: number | null;
  /** `net − cost`; null when `cost` is. */
  margin: number | null;
  /** Counted lines the stock does not follow that name no unit cost (their cost is unknown). */
  uncostedLines: number;
};
/** A row of the work order list. */
type WorkOrderListRow = WorkOrder & {
  typeName: string;
  net: number;
  gross: number;
};

export type {
  ApprovalStatus,
  ComputedTotal,
  CoverageType,
  DeferUrgency,
  DeferredLine,
  DeferredOutcome,
  IssuedPart,
  LineKind,
  LineStock,
  RepeatMatch,
  VatShare,
  WorkOrder,
  WorkOrderCoverage,
  WorkOrderLine,
  WorkOrderLineView,
  WorkOrderListRow,
  WorkOrderProfit,
  WorkOrderState,
  WorkOrderTotal,
  WorkOrderType,
};
