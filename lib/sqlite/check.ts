import { isCalendarDate, isId } from "@handijitcom/data";
import type { FieldIssue } from "@handijitcom/data";
import { getCurrency } from "@handijitcom/tr-codes";
import type { WorkOrderTexts } from "@handijitcom/domain-work-order";

const POLYMORPHIC_TYPE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/;
const WALL_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/;
const MAX_PCT = 10_000;

/** Whether a value was given (an update leaves out what it does not change). */
const given = (value: unknown): boolean => value !== undefined;

/**
 * The checks of a user's input: each reads one value, records what is wrong with it under its
 * field and answers the value to write (undefined when it was not given). A call whose input is
 * not an object is a programmer's mistake (`TypeError`), never a refusal.
 */
type Checker = {
  readonly issues: FieldIssue[];
  add: (field: string, message: string) => void;
  text: (field: string, value: unknown, max?: number) => string | undefined;
  optionalText: (
    field: string,
    value: unknown,
    max?: number
  ) => string | null | undefined;
  code: (field: string, value: unknown) => string | undefined;
  id: (field: string, value: unknown) => string | undefined;
  optionalId: (field: string, value: unknown) => string | null | undefined;
  pair: (
    typeField: string,
    idField: string,
    type: unknown,
    id: unknown
  ) => { type: string | null; id: string | null } | undefined;
  whole: (
    field: string,
    value: unknown,
    min: number,
    max?: number
  ) => number | undefined;
  optionalWhole: (
    field: string,
    value: unknown,
    min: number
  ) => number | null | undefined;
  rate: (field: string, value: unknown) => number | undefined;
  day: (field: string, value: unknown) => string | undefined;
  optionalWallTime: (
    field: string,
    value: unknown
  ) => string | null | undefined;
  choice: <T extends string>(
    field: string,
    value: unknown,
    allowed: readonly T[]
  ) => T | undefined;
  flag: (field: string, value: unknown) => boolean | undefined;
  currency: (field: string, value: unknown) => string | undefined;
};

const createChecker = (texts: WorkOrderTexts): Checker => {
  const issues: FieldIssue[] = [];
  const t = texts.fields;
  const add = (field: string, message: string): void => {
    issues.push({ field, message });
  };
  const text = (
    field: string,
    value: unknown,
    max = 2000
  ): string | undefined => {
    if (!given(value)) return undefined;
    if (typeof value !== "string" || value.length > max) {
      add(field, t.text(max));
      return undefined;
    }
    return value;
  };
  const optionalText = (
    field: string,
    value: unknown,
    max = 200
  ): string | null | undefined => {
    if (value === null) return null;
    const read = text(field, value, max);
    return read === undefined ? undefined : read.trim() === "" ? null : read;
  };
  const id = (field: string, value: unknown): string | undefined => {
    if (!given(value)) return undefined;
    if (!isId(value)) {
      add(field, t.id);
      return undefined;
    }
    return value;
  };
  const optionalId = (
    field: string,
    value: unknown
  ): string | null | undefined => (value === null ? null : id(field, value));
  const whole = (
    field: string,
    value: unknown,
    min: number,
    max = Number.MAX_SAFE_INTEGER
  ): number | undefined => {
    if (!given(value)) return undefined;
    if (!Number.isSafeInteger(value) || (value as number) < min) {
      add(field, min === 1 ? t.positive : t.wholeFrom(min));
      return undefined;
    }
    if ((value as number) > max) {
      add(field, t.rate);
      return undefined;
    }
    return value as number;
  };
  return {
    issues,
    add,
    text,
    optionalText,
    code: (field, value) => {
      if (
        typeof value !== "string" ||
        value.trim() === "" ||
        value.trim().length > 32
      ) {
        add(field, t.code);
        return undefined;
      }
      return value.trim();
    },
    id,
    optionalId,
    pair: (typeField, idField, type, idValue) => {
      if (!given(type) && !given(idValue)) return undefined;
      if (type === null && idValue === null) return { type: null, id: null };
      if (
        type === null ||
        idValue === null ||
        !given(type) ||
        !given(idValue)
      ) {
        add(typeField, t.pair);
        return undefined;
      }
      let ok = true;
      if (typeof type !== "string" || !POLYMORPHIC_TYPE.test(type)) {
        add(typeField, t.polymorphicType);
        ok = false;
      }
      if (!isId(idValue)) {
        add(idField, t.id);
        ok = false;
      }
      return ok ? { type: type as string, id: idValue as string } : undefined;
    },
    whole,
    optionalWhole: (field, value, min) =>
      value === null ? null : whole(field, value, min),
    rate: (field, value) => whole(field, value, 0, MAX_PCT),
    day: (field, value) => {
      if (!given(value)) return undefined;
      if (!isCalendarDate(value)) {
        add(field, t.day);
        return undefined;
      }
      return value;
    },
    optionalWallTime: (field, value) => {
      if (value === null) return null;
      if (!given(value)) return undefined;
      const match = typeof value === "string" ? WALL_TIME.exec(value) : null;
      if (match === null || !isCalendarDate(match[1])) {
        add(field, t.wallTime);
        return undefined;
      }
      return value as string;
    },
    choice: <T extends string>(
      field: string,
      value: unknown,
      allowed: readonly T[]
    ): T | undefined => {
      if (!given(value)) return undefined;
      if (!allowed.includes(value as T)) {
        add(field, t.choice(allowed));
        return undefined;
      }
      return value as T;
    },
    flag: (field, value) => {
      if (!given(value)) return undefined;
      if (typeof value !== "boolean") {
        add(field, t.boolean);
        return undefined;
      }
      return value;
    },
    currency: (field, value) => {
      if (!given(value)) return undefined;
      const found = typeof value === "string" ? getCurrency(value) : null;
      if (found === null || found.code !== value || found.minorUnit === null) {
        add(field, t.currency);
        return undefined;
      }
      return value as string;
    },
  };
};

/** Throws `TypeError` unless `input` is a plain object (a call from code, not a user's input). */
const assertInput: (
  method: string,
  input: unknown
) => asserts input is Record<string, unknown> = (method, input) => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new TypeError(`workorder: ${method} takes an object`);
};

export type { Checker };
export { assertInput, createChecker };
