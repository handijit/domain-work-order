import type {
  AddLineInput,
  AssignLineSerialInput,
  ConfirmReturnJobInput,
  CreateFreeRevisitInput,
  CreateWorkOrderInput,
  DeferredQuery,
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
  WorkOrderQuery,
} from "./inputs";
import type {
  DeferredLine,
  IssuedPart,
  LineStock,
  RepeatMatch,
  WorkOrder,
  WorkOrderCoverage,
  WorkOrderLine,
  WorkOrderLineView,
  WorkOrderListRow,
  WorkOrderProfit,
  WorkOrderTotal,
  WorkOrderType,
} from "./model";

/** A record to remove under the optimistic lock. */
type RemoveInput = {
  id: string;
  version: number;
};
/** A page of rows with the count of every match. */
type Page<T> = {
  rows: readonly T[];
  total: number;
};
/**
 * The work order service: what a page may call over the bridge. All of it runs synchronously in
 * the data process, each write in one transaction (nested in the caller's when one is open).
 * The flow's steps (start work, complete, reopen …) are `@handijitcom/workflow`'s `transition` on
 * the subject `workorder.work_order`; this service keeps the records and their rules.
 */
type WorkOrderApi = {
  listTypes: (input?: { activeOnly?: boolean }) => readonly WorkOrderType[];
  getType: (input: { id: string }) => WorkOrderType | null;
  getWorkOrder: (input: { id: string }) => WorkOrder | null;
  listWorkOrders: (input?: WorkOrderQuery) => Page<WorkOrderListRow>;
  listChildren: (input: { id: string }) => readonly WorkOrder[];
  getCoverage: (input: { workOrderId: string }) => WorkOrderCoverage | null;
  listLines: (input: { workOrderId: string }) => readonly WorkOrderLineView[];
  getLine: (input: { id: string }) => WorkOrderLine | null;
  lineStock: (input: { id: string }) => LineStock | null;
  getTotal: (input: { workOrderId: string }) => WorkOrderTotal | null;
  listDeferred: (input?: DeferredQuery) => Page<DeferredLine>;
  findRepeats: (input: { id: string }) => readonly RepeatMatch[];
  issuedParts: (input: { workOrderId: string }) => readonly IssuedPart[];
  profitability: (input: ProfitabilityQuery) => readonly WorkOrderProfit[];
  saveType: (input: SaveTypeInput) => WorkOrderType;
  removeType: (input: RemoveInput) => void;
  createWorkOrder: (input: CreateWorkOrderInput) => WorkOrder;
  createFreeRevisit: (input: CreateFreeRevisitInput) => WorkOrder;
  updateWorkOrder: (input: UpdateWorkOrderInput) => WorkOrder;
  removeWorkOrder: (input: RemoveInput) => void;
  saveCoverage: (input: SaveCoverageInput) => WorkOrderCoverage;
  removeCoverage: (input: RemoveInput) => void;
  addLine: (input: AddLineInput) => WorkOrderLine;
  updateLine: (input: UpdateLineInput) => WorkOrderLine;
  removeLine: (input: RemoveInput) => void;
  setLineApproval: (input: SetApprovalInput) => WorkOrderLine;
  setDeferredOutcome: (input: SetDeferredOutcomeInput) => WorkOrderLine;
  moveLine: (input: MoveLineInput) => WorkOrderLine;
  assignLineSerial: (input: AssignLineSerialInput) => WorkOrderLine;
  retryReservations: (input?: RetryReservationsInput) => number;
  linkRepeat: (input: LinkRepeatInput) => WorkOrder;
  confirmReturnJob: (input: ConfirmReturnJobInput) => WorkOrder;
};
/** A method a page may call. */
type WorkOrderMethod = keyof WorkOrderApi;
/** The service as a page reaches it: the same methods, answering with promises. */
type WorkOrderClient = {
  [Method in WorkOrderMethod]: (
    ...args: Parameters<WorkOrderApi[Method]>
  ) => Promise<ReturnType<WorkOrderApi[Method]>>;
};

export type {
  Page,
  RemoveInput,
  WorkOrderApi,
  WorkOrderClient,
  WorkOrderMethod,
};
