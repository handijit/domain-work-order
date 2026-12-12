import { definePermissions } from "@handijitcom/access";
import type { PermissionRegistry } from "@handijitcom/access";
import { compileWorkflow } from "@handijitcom/workflow";
import type {
  CompileOptions,
  StateDefinition,
  TransitionDefinition,
  Workflow,
  WorkflowDefinition,
  WorkflowExtension,
} from "@handijitcom/workflow";

import type { WorkOrderState } from "../types/model";
import type { WorkOrderRequirement } from "../types/ports";
import {
  FIELD_FLOW,
  NO_PENDING_APPROVAL,
  REOPEN_PERMISSION,
  REQUIRED_FORM,
  WORK_ORDER_TRANSITIONS,
  WORK_ORDER_TYPE,
  WORKSHOP_FLOW,
} from "./constants";
import { WORK_ORDER_TEXTS, withWorkOrderTexts } from "./texts";
import type { WorkOrderTextOverrides } from "./texts";

/**
 * The package's own permissions in `@handijitcom/access`'s registry: the reopening a manager
 * holds. An engine merges it with `WORKFLOW_PERMISSIONS` and its other packages' registries.
 */
const WORK_ORDER_PERMISSIONS: PermissionRegistry =
  /* @__PURE__ */ definePermissions([
    {
      key: REOPEN_PERMISSION,
      label: WORK_ORDER_TEXTS.permissions.reopen,
      group: WORK_ORDER_TEXTS.permissions.group,
    },
  ]);

const OWN_REQUIREMENTS: ReadonlySet<string> = new Set([
  NO_PENDING_APPROVAL,
  REQUIRED_FORM,
]);
const TRANSITION_KEYS: ReadonlySet<string> = new Set(WORK_ORDER_TRANSITIONS);

/**
 * Throws `TypeError` for a host requirement that is not one: an empty or repeated key, one of
 * the package's own, a transition the package's flows do not know (a programmer's mistake).
 */
const assertRequirements = (
  requirements: readonly WorkOrderRequirement[]
): void => {
  const seen = new Set<string>();
  for (const { key, transitions } of requirements) {
    if (typeof key !== "string" || key === "" || OWN_REQUIREMENTS.has(key))
      throw new TypeError(
        `workorder: "${String(key)}" is not a host requirement key`
      );
    if (seen.has(key))
      throw new TypeError(`workorder: requirement "${key}" is given twice`);
    seen.add(key);
    if (transitions.length === 0)
      throw new TypeError(
        `workorder: requirement "${key}" guards no transition`
      );
    for (const transition of transitions)
      if (!TRANSITION_KEYS.has(transition))
        throw new TypeError(
          `workorder: requirement "${key}" names the unknown transition "${String(transition)}"`
        );
  }
};

/**
 * The default flow of a work order (engine specification §4, "Durum akışı"), as
 * `@handijitcom/workflow` reads it: the workshop flow leaves `en_route` out. Completion asks that
 * no line waits for approval and that the intake form is filled (the host's hook); reopening a
 * completed, delivered or closed order needs `workorder.reopen` and a reason; cancelling leaves
 * any open state. The host's requirements join the transitions they name. A sector package lays
 * its stage sets and extra rules over it.
 */
const workOrderDefinition = (
  workshop: boolean,
  overrides: WorkOrderTextOverrides = {},
  requirements: readonly WorkOrderRequirement[] = []
): WorkflowDefinition => {
  assertRequirements(requirements);
  const texts = withWorkOrderTexts(overrides);
  const state = (
    key: WorkOrderState,
    extra: Omit<StateDefinition, "key" | "label"> = {}
  ): StateDefinition => ({ key, label: texts.states[key], ...extra });
  const t = texts.transitions;
  const beforeWork: WorkOrderState[] = workshop
    ? ["open", "planned"]
    : ["open", "planned", "en_route"];
  const open: WorkOrderState[] = [
    ...beforeWork,
    "in_progress",
    "awaiting_approval",
    "awaiting_parts",
    "at_external_service",
  ];
  const transitions: TransitionDefinition[] = [
    { key: "plan", label: t.plan, from: ["open"], to: "planned" },
    ...(workshop
      ? []
      : [
          {
            key: "set_out",
            label: t.set_out,
            from: ["planned"],
            to: "en_route",
          },
        ]),
    { key: "start", label: t.start, from: beforeWork, to: "in_progress" },
    {
      key: "await_approval",
      label: t.await_approval,
      from: ["in_progress"],
      to: "awaiting_approval",
    },
    {
      key: "await_parts",
      label: t.await_parts,
      from: ["in_progress"],
      to: "awaiting_parts",
    },
    {
      key: "send_external",
      label: t.send_external,
      from: ["in_progress"],
      to: "at_external_service",
    },
    {
      key: "resume",
      label: t.resume,
      from: ["awaiting_approval", "awaiting_parts", "at_external_service"],
      to: "in_progress",
    },
    {
      key: "complete",
      label: t.complete,
      from: ["in_progress"],
      to: "completed",
      requires: [{ key: NO_PENDING_APPROVAL }, { key: REQUIRED_FORM }],
    },
    { key: "deliver", label: t.deliver, from: ["completed"], to: "delivered" },
    { key: "close", label: t.close, from: ["delivered"], to: "closed" },
    {
      key: "reopen",
      label: t.reopen,
      from: ["completed", "delivered", "closed"],
      to: "in_progress",
      permissions: [REOPEN_PERMISSION],
      reason: "required",
      tone: "warning",
    },
    {
      key: "cancel",
      label: t.cancel,
      from: open,
      to: "cancelled",
      reason: "required",
      tone: "danger",
    },
  ];
  const guarded = transitions.map((transition) => {
    const extra = requirements
      .filter((r) =>
        (r.transitions as readonly string[]).includes(transition.key)
      )
      .map(({ key, message }) =>
        message === undefined ? { key } : { key, message }
      );
    return extra.length === 0
      ? transition
      : { ...transition, requires: [...(transition.requires ?? []), ...extra] };
  });
  return {
    key: workshop ? WORKSHOP_FLOW : FIELD_FLOW,
    subjectType: WORK_ORDER_TYPE,
    label: workshop ? texts.flows.workshop : texts.flows.field,
    initial: "open",
    states: [
      state("open", { tone: "info" }),
      state("planned", { tone: "info" }),
      ...(workshop ? [] : [state("en_route", { tone: "progress" })]),
      state("in_progress", { tone: "progress" }),
      state("awaiting_approval", { tone: "warning" }),
      state("awaiting_parts", { tone: "warning" }),
      state("at_external_service", { tone: "warning" }),
      state("completed", { tone: "success" }),
      state("delivered", { tone: "success" }),
      state("closed", { final: true, tone: "neutral" }),
      state("cancelled", { final: true, tone: "danger" }),
    ],
    transitions: guarded,
    fields: {
      complaint: texts.fieldNames.complaint,
      finding: texts.fieldNames.finding,
      work_done: texts.fieldNames.workDone,
    },
  };
};

/** The code layers over each of the two flows: a sector package's. */
type WorkOrderLayers = {
  field?: readonly WorkflowExtension[];
  workshop?: readonly WorkflowExtension[];
};

/** Options of `compileWorkOrderWorkflows`. */
type CompileWorkOrderOptions = CompileOptions & {
  /** The program's words for the states, transitions and flows. */
  workOrderTexts?: WorkOrderTextOverrides;
  /**
   * The host's requirements on the flows' transitions (the service takes the same list); not
   * `@handijitcom/workflow`'s `requirements`, the list of known keys.
   */
  hostRequirements?: readonly WorkOrderRequirement[];
};

/**
 * The two flows of a work order, each compiled with its code layers: the field flow
 * (`workorder.field`, with `en_route`) and the workshop flow (`workorder.workshop`). The engine
 * hands them to `createWorkflowService` with the service's `workflowParts`.
 */
const compileWorkOrderWorkflows = (
  layers: WorkOrderLayers = {},
  { workOrderTexts, hostRequirements, ...options }: CompileWorkOrderOptions = {}
): readonly [field: Workflow, workshop: Workflow] => [
  compileWorkflow(
    workOrderDefinition(false, workOrderTexts, hostRequirements),
    layers.field ?? [],
    options
  ),
  compileWorkflow(
    workOrderDefinition(true, workOrderTexts, hostRequirements),
    layers.workshop ?? [],
    options
  ),
];

export type { CompileWorkOrderOptions, WorkOrderLayers };
export {
  compileWorkOrderWorkflows,
  WORK_ORDER_PERMISSIONS,
  workOrderDefinition,
};
