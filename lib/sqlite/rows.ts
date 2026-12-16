import type { Row } from "@handijitcom/data";
import { lineNet } from "@handijitcom/domain-work-order";
import type {
  ApprovalStatus,
  CoverageType,
  DeferredOutcome,
  DeferUrgency,
  LineKind,
  WorkOrder,
  WorkOrderCoverage,
  WorkOrderLine,
  WorkOrderState,
  WorkOrderTotal,
  WorkOrderType,
} from "@handijitcom/domain-work-order";

const textOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** A `workorder_type` row as the type the service answers. */
const toType = (row: Row): WorkOrderType => ({
  id: row.id as string,
  version: row.version as number,
  code: row.code as string,
  name: row.name as string,
  stageSet: textOrNull(row.stage_set),
  formTemplateRef: textOrNull(row.form_template_ref),
  defaultDurationMin:
    typeof row.default_duration_min === "number"
      ? row.default_duration_min
      : null,
  coverageRequired: row.coverage_required === 1,
  workshop: row.workshop === 1,
  multiObject: row.multi_object === 1,
  multiPart: row.multi_part === 1,
  active: row.active === 1,
  updatedAt: row.updated_at as string,
});

/** A `workorder_work_order` row as the work order the service answers. */
const toWorkOrder = (row: Row): WorkOrder => ({
  id: row.id as string,
  version: row.version as number,
  code: row.code as string,
  typeId: row.type_id as string,
  parentId: textOrNull(row.parent_id),
  customerAccountId: textOrNull(row.customer_account_id),
  locationId: textOrNull(row.location_id),
  objectType: textOrNull(row.object_type),
  objectId: textOrNull(row.object_id),
  originType: textOrNull(row.origin_type),
  originId: textOrNull(row.origin_id),
  status: row.status as WorkOrderState,
  stage: textOrNull(row.stage),
  currency: row.currency as string,
  complaint: row.complaint as string,
  complaintCategory: textOrNull(row.complaint_category),
  finding: row.finding as string,
  workDone: row.work_done as string,
  note: row.note as string,
  plannedStart: textOrNull(row.planned_start),
  plannedEnd: textOrNull(row.planned_end),
  openedOn: row.opened_on as string,
  completedOn: textOrNull(row.completed_on),
  repeatOfId: textOrNull(row.repeat_of_id),
  returnJob: row.return_job === 1,
  returnConfirmedAt: textOrNull(row.return_confirmed_at),
  createdAt: row.created_at as string,
  updatedAt: row.updated_at as string,
});

/** A `workorder_coverage` row as the coverage record. */
const toCoverage = (row: Row): WorkOrderCoverage => ({
  id: row.id as string,
  version: row.version as number,
  workOrderId: row.work_order_id as string,
  type: row.coverage_type as CoverageType,
  payerAccountId: textOrNull(row.payer_account_id),
  capAmount: typeof row.cap_amount === "number" ? row.cap_amount : null,
  deductible: typeof row.deductible === "number" ? row.deductible : null,
  currency: row.currency as string,
  reference: row.reference as string,
  note: row.note as string,
  updatedAt: row.updated_at as string,
});

/** A `workorder_line` row as the line, its net worked out in `currency`. */
const toLine = (row: Row, currency: string): WorkOrderLine => {
  const line = {
    id: row.id as string,
    version: row.version as number,
    workOrderId: row.work_order_id as string,
    sortOrder: row.sort_order as number,
    kind: row.kind as LineKind,
    description: row.description as string,
    itemType: textOrNull(row.item_type),
    itemId: textOrNull(row.item_id),
    warehouseId: textOrNull(row.warehouse_id),
    quantity: row.quantity as number,
    unitCode: textOrNull(row.unit_code),
    unitPrice: row.unit_price as number,
    discountRate: row.discount_rate as number,
    vatRate: row.vat_rate as number,
    unitCost: typeof row.unit_cost === "number" ? row.unit_cost : null,
    stockCost: typeof row.stock_cost === "number" ? row.stock_cost : null,
    serialNo: textOrNull(row.serial_no),
    serialId: textOrNull(row.serial_id),
    employeeId: textOrNull(row.employee_id),
    coverageIncluded: row.coverage_included === 1,
    deductStock: row.deduct_stock === 1,
    partClass: textOrNull(row.part_class),
    approvalStatus: row.approval_status as ApprovalStatus,
    deferUrgency: textOrNull(row.defer_urgency) as DeferUrgency | null,
    deferUntil: textOrNull(row.defer_until),
    deferredOutcome: textOrNull(row.deferred_outcome) as DeferredOutcome | null,
    movedToLineId: textOrNull(row.moved_to_line_id),
    note: row.note as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
  return { ...line, net: lineNet(line, currency) };
};

/** A `workorder_total` row as the total. */
const toTotal = (row: Row): WorkOrderTotal => ({
  workOrderId: row.work_order_id as string,
  currency: row.currency as string,
  lineCount: row.line_count as number,
  labourNet: row.labour_net as number,
  partNet: row.part_net as number,
  serviceNet: row.service_net as number,
  surchargeNet: row.surcharge_net as number,
  externalServiceNet: row.external_service_net as number,
  net: row.net as number,
  vat: row.vat as number,
  gross: row.gross as number,
  coveredNet: row.covered_net as number,
  uncoveredNet: row.uncovered_net as number,
  pendingCount: row.pending_count as number,
  pendingNet: row.pending_net as number,
  deferredNet: row.deferred_net as number,
  rejectedNet: row.rejected_net as number,
});

export { toCoverage, toLine, toTotal, toType, toWorkOrder };
