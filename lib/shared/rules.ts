import {
  asKurus,
  asPct2,
  asPrice4,
  asQty4,
  lineAmount,
  percentOf,
} from "@handijitcom/decimal";
import { minorUnitOf } from "@handijitcom/tr-codes";

import type {
  ApprovalStatus,
  ComputedTotal,
  LineKind,
  VatShare,
  WorkOrderLine,
  WorkOrderState,
} from "../types/model";
import {
  COUNTED_APPROVALS,
  LOCKED_STATES,
  RESERVING_APPROVALS,
} from "./constants";

const COUNTED: ReadonlySet<string> = new Set(COUNTED_APPROVALS);
const RESERVING: ReadonlySet<string> = new Set(RESERVING_APPROVALS);
const LOCKED: ReadonlySet<string> = new Set(LOCKED_STATES);

/** Whether a line of this approval counts in the total and leaves the stock on completion. */
const isCounted = (status: ApprovalStatus): boolean => COUNTED.has(status);

/** Whether a part line of this approval holds a reservation while its order is open. */
const isReserving = (status: ApprovalStatus): boolean => RESERVING.has(status);

/** Whether a work order in this state is locked (its lines and fields no longer change). */
const isLocked = (state: WorkOrderState): boolean => LOCKED.has(state);

/** What a line's net needs. */
type NetInput = Pick<WorkOrderLine, "quantity" | "unitPrice" | "discountRate">;

/**
 * A line's net of VAT in the minor unit of `currency`: `round(qty4 × price4 × 10^d / 10⁸)` less
 * `round(that × discount / 10⁴)` (ORTAK §4), through `@handijitcom/decimal`.
 */
const lineNet = (line: NetInput, currency: string): number => {
  const gross = lineAmount(asQty4(line.quantity), asPrice4(line.unitPrice), {
    minorDigits: minorUnitOf(currency),
  });
  return gross - percentOf(gross, asPct2(line.discountRate));
};

/** What `computeTotal` reads of a line. */
type TotalLine = NetInput &
  Pick<
    WorkOrderLine,
    "kind" | "approvalStatus" | "vatRate" | "coverageIncluded"
  >;

const KIND_FIELD: Record<
  LineKind,
  "labourNet" | "partNet" | "serviceNet" | "surchargeNet" | "externalServiceNet"
> = {
  labour: "labourNet",
  part: "partNet",
  service: "serviceNet",
  surcharge: "surchargeNet",
  external_service: "externalServiceNet",
};

/**
 * A work order's total from its live lines: only `not_required` and `approved` lines count; the
 * net per kind, inside and outside the coverage; VAT rounded once per rate over the counted
 * lines' net (the invoice's VAT is `@handijitcom/domain-tax`'s on its own lines); what waits for
 * approval, is deferred or rejected, apart.
 */
const computeTotal = (
  lines: readonly TotalLine[],
  currency: string
): ComputedTotal => {
  const total = {
    currency,
    lineCount: lines.length,
    labourNet: 0,
    partNet: 0,
    serviceNet: 0,
    surchargeNet: 0,
    externalServiceNet: 0,
    net: 0,
    vat: 0,
    gross: 0,
    coveredNet: 0,
    uncoveredNet: 0,
    pendingCount: 0,
    pendingNet: 0,
    deferredNet: 0,
    rejectedNet: 0,
  };
  const byRate = new Map<number, number>();
  for (const line of lines) {
    const net = lineNet(line, currency);
    if (isCounted(line.approvalStatus)) {
      total[KIND_FIELD[line.kind]] += net;
      total.net += net;
      if (line.coverageIncluded) total.coveredNet += net;
      else total.uncoveredNet += net;
      byRate.set(line.vatRate, (byRate.get(line.vatRate) ?? 0) + net);
    } else if (line.approvalStatus === "pending") {
      total.pendingCount += 1;
      total.pendingNet += net;
    } else if (line.approvalStatus === "deferred") total.deferredNet += net;
    else total.rejectedNet += net;
  }
  const vatByRate: VatShare[] = [...byRate]
    .sort(([a], [b]) => a - b)
    .map(([rate, base]) => ({
      rate,
      base,
      vat: percentOf(asKurus(base), asPct2(rate)),
    }));
  total.vat = vatByRate.reduce((sum, share) => sum + share.vat, 0);
  total.gross = total.net + total.vat;
  return { ...total, vatByRate };
};

/** What the default repeat keys read. */
type RepeatKeyInput = {
  complaintCategory: string | null;
  lines: readonly Pick<WorkOrderLine, "kind" | "itemType" | "itemId">[];
};

/**
 * The default repeat-fault match keys (the engine's repeat-fault rule): the complaint category, and the product
 * card of each part line. Free text never matches.
 */
const defaultRepeatKeys = ({
  complaintCategory,
  lines,
}: RepeatKeyInput): string[] => [
  ...new Set([
    ...(complaintCategory === null ? [] : [`category:${complaintCategory}`]),
    ...lines.flatMap((line) =>
      line.kind === "part" && line.itemType !== null && line.itemId !== null
        ? [`item:${line.itemType}:${line.itemId}`]
        : []
    ),
  ]),
];

export type { NetInput, RepeatKeyInput, TotalLine };
export {
  computeTotal,
  defaultRepeatKeys,
  isCounted,
  isLocked,
  isReserving,
  lineNet,
};
