// The pure entry: constants, the error class, the rules of a line and a total, the texts, the
// flows over @handijitcom/workflow, the permission registry and the service bridge. It imports
// neither `node:*` nor `electron`, so it loads in Electron's main process, the data process, a
// preload, a page and Node. The list below IS the entry's public contract; this file holds no
// logic.
export {
  createWorkOrderClient,
  createWorkOrderDispatcher,
  isWorkOrderMethod,
  WORK_ORDER_ERROR_REVIVERS,
  WORK_ORDER_METHODS,
  WORK_ORDER_WRITE_METHODS,
} from "./shared/bridge";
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
} from "./shared/constants";
export {
  isWorkOrderError,
  isWorkOrderErrorCode,
  reviveWorkOrderError,
  WORK_ORDER_REFUSAL_CODES,
  WorkOrderError,
  workOrderError,
} from "./shared/errors";
export type { WorkOrderErrorCode, WorkOrderRefusal } from "./shared/errors";
export {
  compileWorkOrderWorkflows,
  WORK_ORDER_PERMISSIONS,
  workOrderDefinition,
} from "./shared/flows";
export type { CompileWorkOrderOptions, WorkOrderLayers } from "./shared/flows";
export {
  computeTotal,
  defaultRepeatKeys,
  isCounted,
  isLocked,
  isReserving,
  lineNet,
} from "./shared/rules";
export type { NetInput, RepeatKeyInput, TotalLine } from "./shared/rules";
export { WORK_ORDER_TEXTS, withWorkOrderTexts } from "./shared/texts";
export type {
  TransitionKey,
  WorkOrderTextOverrides,
  WorkOrderTexts,
} from "./shared/texts";
export type * from "./types/api";
export type * from "./types/inputs";
export type * from "./types/model";
export type * from "./types/ports";
