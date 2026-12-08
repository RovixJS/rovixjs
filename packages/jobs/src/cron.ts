import { SchedulerError } from "./errors.js";

export interface ParsedCronExpression {
  readonly daysOfMonth: ReadonlySet<number>;
  readonly daysOfWeek: ReadonlySet<number>;
  readonly expression: string;
  readonly hours: ReadonlySet<number>;
  readonly minutes: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly restrictedDayOfMonth: boolean;
  readonly restrictedDayOfWeek: boolean;
}

const PRESETS: Record<string, string> = {
  "@annually": "0 0 1 1 *",
  "@daily": "0 0 * * *",
  "@hourly": "0 * * * *",
  "@midnight": "0 0 * * *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@yearly": "0 0 1 1 *",
};

const MONTH_ALIASES: Record<string, number> = {
  apr: 4,
  aug: 8,
  dec: 12,
  feb: 2,
  jan: 1,
  jul: 7,
  jun: 6,
  mar: 3,
  may: 5,
  nov: 11,
  oct: 10,
  sep: 9,
};

const WEEKDAY_ALIASES: Record<string, number> = {
  fri: 5,
  mon: 1,
  sat: 6,
  sun: 0,
  thu: 4,
  tue: 2,
  wed: 3,
};

function parseCronToken(
  token: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
): number {
  const lower = token.trim().toLowerCase();
  if (aliases !== undefined && Object.hasOwn(aliases, lower)) {
    return aliases[lower] as number;
  }
  if (!/^\d+$/.test(lower)) {
    throw new SchedulerError(`Invalid cron field value "${token}".`);
  }
  const num = Number.parseInt(lower, 10);
  if (num === 7 && max === 7 && min === 0) {
    return 0;
  }
  if (num < min || num > max) {
    throw new SchedulerError(
      `Cron value "${token}" out of bounds [${String(min)}..${String(max)}].`,
    );
  }
  return num;
}

function parseCronField(
  rawField: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
): ReadonlySet<number> {
  const result = new Set<number>();
  const parts = rawField.split(",");

  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.length === 0) {
      throw new SchedulerError(`Empty cron field segment in "${rawField}".`);
    }

    const [rangePart, stepPart, ...extra] = trimmed.split("/");
    if (extra.length > 0 || rangePart === undefined) {
      throw new SchedulerError(`Invalid cron step syntax "${trimmed}".`);
    }

    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) {
        throw new SchedulerError(`Invalid cron step "${stepPart}" in "${trimmed}".`);
      }
      step = Number.parseInt(stepPart, 10);
      if (step < 1) {
        throw new SchedulerError(`Cron step must be >= 1 in "${trimmed}".`);
      }
    }

    if (rangePart === "*") {
      const upper = max === 7 ? 6 : max;
      for (let v = min; v <= upper; v += step) {
        result.add(v);
      }
      continue;
    }

    if (rangePart.includes("-")) {
      const [startStr, endStr, ...more] = rangePart.split("-");
      if (more.length > 0 || startStr === undefined || endStr === undefined) {
        throw new SchedulerError(`Invalid cron range "${rangePart}".`);
      }
      const start = parseCronToken(startStr, min, max, aliases);
      const end =
        endStr === "7" && min === 0 && max === 7 ? 7 : parseCronToken(endStr, min, max, aliases);
      if (start > end) {
        throw new SchedulerError(
          `Cron range start (${String(start)}) exceeds end (${String(end)}).`,
        );
      }
      for (let v = start; v <= end; v += step) {
        result.add(v === 7 && max === 7 ? 0 : v);
      }
      continue;
    }

    const single = parseCronToken(rangePart, min, max, aliases);
    if (stepPart !== undefined) {
      const upper = max === 7 ? 6 : max;
      for (let v = single; v <= upper; v += step) {
        result.add(v);
      }
    } else {
      result.add(single);
    }
  }

  if (result.size === 0) {
    throw new SchedulerError(`Cron field "${rawField}" matched zero values.`);
  }
  return result;
}

export function parseCronExpression(expression: string): ParsedCronExpression {
  const trimmed = expression.trim();
  const expanded = PRESETS[trimmed.toLowerCase()] ?? trimmed;
  const fields = expanded.split(/\s+/);
  if (fields.length !== 5) {
    throw new SchedulerError(
      `Cron expression "${expression}" must have exactly 5 fields (minute hour day-of-month month day-of-week).`,
    );
  }

  const [minField, hourField, domField, monthField, dowField] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];

  return Object.freeze({
    daysOfMonth: parseCronField(domField, 1, 31),
    daysOfWeek: parseCronField(dowField, 0, 7, WEEKDAY_ALIASES),
    expression: expanded,
    hours: parseCronField(hourField, 0, 23),
    minutes: parseCronField(minField, 0, 59),
    months: parseCronField(monthField, 1, 12, MONTH_ALIASES),
    restrictedDayOfMonth: domField !== "*",
    restrictedDayOfWeek: dowField !== "*",
  });
}

export function validateTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch (cause) {
    throw new SchedulerError(`Invalid IANA timezone "${timeZone}".`, cause);
  }
}

interface ZonedDateParts {
  readonly day: number;
  readonly dayOfWeek: number;
  readonly hour: number;
  readonly minute: number;
  readonly month: number;
  readonly year: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Fri: 5,
  Mon: 1,
  Sat: 6,
  Sun: 0,
  Thu: 4,
  Tue: 2,
  Wed: 3,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat("en-US", {
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
      month: "2-digit",
      timeZone,
      weekday: "short",
      year: "numeric",
    });
    if (formatterCache.size < 128) {
      formatterCache.set(timeZone, fmt);
    }
  }
  return fmt;
}

export function getZonedDateParts(timestampMs: number, timeZone = "UTC"): ZonedDateParts {
  if (timeZone === "UTC" || timeZone === "Etc/UTC") {
    const d = new Date(timestampMs);
    return {
      day: d.getUTCDate(),
      dayOfWeek: d.getUTCDay(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      month: d.getUTCMonth() + 1,
      year: d.getUTCFullYear(),
    };
  }

  const parts = getFormatter(timeZone).formatToParts(new Date(timestampMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let dayOfWeek = 0;

  for (const part of parts) {
    if (part.type === "year") year = Number.parseInt(part.value, 10);
    else if (part.type === "month") month = Number.parseInt(part.value, 10);
    else if (part.type === "day") day = Number.parseInt(part.value, 10);
    else if (part.type === "hour") hour = Number.parseInt(part.value, 10) % 24;
    else if (part.type === "minute") minute = Number.parseInt(part.value, 10);
    else if (part.type === "weekday") dayOfWeek = WEEKDAY_MAP[part.value] ?? 0;
  }

  return { day, dayOfWeek, hour, minute, month, year };
}

function matchesDay(parsed: ParsedCronExpression, dayOfMonth: number, dayOfWeek: number): boolean {
  const domMatch = parsed.daysOfMonth.has(dayOfMonth);
  const dowMatch = parsed.daysOfWeek.has(dayOfWeek);
  // Standard Vixie cron semantics: if both DOM and DOW are restricted (non-*), either matches.
  if (parsed.restrictedDayOfMonth && parsed.restrictedDayOfWeek) {
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
}

/**
 * Compute the next UTC timestamp (aligned to minute boundary) matching `parsed` strictly after `afterMs`.
 */
export function getNextCronRunMs(
  parsed: ParsedCronExpression,
  afterMs: number,
  timeZone = "UTC",
): number {
  const startMinuteMs = (Math.floor(afterMs / 60_000) + 1) * 60_000;
  const maxMinutesToScan = 4 * 366 * 24 * 60; // 4 years covers leap years cleanly

  let cursorMs = startMinuteMs;
  for (let i = 0; i < maxMinutesToScan;) {
    const parts = getZonedDateParts(cursorMs, timeZone);

    if (!parsed.months.has(parts.month) || !matchesDay(parsed, parts.day, parts.dayOfWeek)) {
      // Skip ahead to near end of day if UTC, or 1 hour at a time safely across DST boundaries
      const stepMinutes =
        timeZone === "UTC" || timeZone === "Etc/UTC"
          ? Math.max(1, (23 - parts.hour) * 60 + (60 - parts.minute))
          : 60 - parts.minute;
      cursorMs += stepMinutes * 60_000;
      i += stepMinutes;
      continue;
    }

    if (!parsed.hours.has(parts.hour)) {
      const stepMinutes = Math.max(1, 60 - parts.minute);
      cursorMs += stepMinutes * 60_000;
      i += stepMinutes;
      continue;
    }

    if (parsed.minutes.has(parts.minute)) {
      return cursorMs;
    }

    cursorMs += 60_000;
    i += 1;
  }

  throw new SchedulerError(
    `Could not find next cron occurrence within 4 years for "${parsed.expression}".`,
  );
}
