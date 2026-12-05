const ISO_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Branded ISO-8601 calendar date string (`YYYY-MM-DD`) representing a timezone-free date.
 */
export type IsoDateString = string & { readonly __rovixDateOnly?: unique symbol };

/**
 * Branded ISO-8601 UTC timestamp string (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 */
export type IsoTimestampString = string & { readonly __rovixUtcTimestamp?: unique symbol };

export interface ParsedDateOnly {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface TimeZoneDayRange {
  readonly date: IsoDateString;
  readonly timeZone: string;
  readonly start: Date;
  readonly endInclusive: Date;
  readonly endExclusive: Date;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function assertValidTimeZone(timeZone: string): void {
  if (typeof timeZone !== "string" || timeZone.trim().length === 0) {
    throw new RangeError("Explicit IANA timeZone (e.g. 'UTC' or 'America/New_York') is required.");
  }
  // Validates IANA timezone via Intl without silently falling back to process local tz
  new Intl.DateTimeFormat("en-US", { timeZone });
}

/**
 * Type guard checking strict calendar validity for `YYYY-MM-DD` date-only strings
 * (rejects invalid calendar dates like `"2026-02-30"`).
 */
export function isIsoDateString(value: string): value is IsoDateString {
  const match = ISO_DATE_ONLY_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(year, month);
}

/**
 * Checks whether a string is a full ISO-8601 timestamp carrying an explicit UTC offset or `Z`.
 */
export function isIsoTimestampString(value: string): value is IsoTimestampString {
  return ISO_TIMESTAMP_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * Parses and validates an ISO `YYYY-MM-DD` calendar date string.
 */
export function parseDateOnly(value: string): ParsedDateOnly {
  if (!isIsoDateString(value)) {
    throw new RangeError(
      `Invalid ISO date-only string "${value}". Expected valid calendar date in YYYY-MM-DD format.`,
    );
  }
  const match = ISO_DATE_ONLY_PATTERN.exec(value);
  if (!match) {
    throw new RangeError(`Invalid ISO date-only string "${value}".`);
  }
  return Object.freeze({
    day: Number(match[3]),
    month: Number(match[2]),
    year: Number(match[1]),
  });
}

/**
 * Formats an instant as `YYYY-MM-DD` inside an EXPLICIT IANA time zone
 * (never relies on server-local `Date.getFullYear()` / `getDate()`).
 */
export function formatDateOnlyInTimeZone(date: Date, timeZone: string): IsoDateString {
  assertValidTimeZone(timeZone);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Invalid Date passed to formatDateOnlyInTimeZone.");
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error(`Failed to format date in timeZone "${timeZone}".`);
  }

  return `${year}-${month}-${day}`;
}

/**
 * Returns today's calendar `YYYY-MM-DD` date in the caller-specified IANA time zone.
 */
export function todayDateOnlyInTimeZone(timeZone: string, now: Date = new Date()): IsoDateString {
  return formatDateOnlyInTimeZone(now, timeZone);
}

/**
 * Converts a `Date`, epoch ms number, ISO timestamp, or `YYYY-MM-DD` date-only string
 * to a canonical UTC ISO timestamp string (`...Z`). Date-only strings interpret at `00:00:00.000Z`.
 */
export function toUtcTimestamp(input: Date | number | string): IsoTimestampString {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) {
      throw new RangeError("Invalid Date provided to toUtcTimestamp.");
    }
    return input.toISOString();
  }

  if (typeof input === "number") {
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) {
      throw new RangeError(`Invalid epoch timestamp "${String(input)}".`);
    }
    return d.toISOString();
  }

  if (isIsoDateString(input)) {
    const { year, month, day } = parseDateOnly(input);
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0)).toISOString();
  }

  const parsedMs = Date.parse(input);
  if (Number.isNaN(parsedMs)) {
    throw new RangeError(`Invalid timestamp string "${input}".`);
  }
  return new Date(parsedMs).toISOString();
}

function getZonedWallClockUtcMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(new Date(instantMs));

  const num = (type: string): number => {
    const raw = parts.find((p) => p.type === type)?.value;
    return raw !== undefined ? Number(raw) : 0;
  };

  return Date.UTC(
    num("year"),
    num("month") - 1,
    num("day"),
    num("hour"),
    num("minute"),
    num("second"),
  );
}

function resolveZonedMidnightUtcMs(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): number {
  const targetWallMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  let candidate = targetWallMs;
  for (let pass = 0; pass < 3; pass++) {
    const observedWallMs = getZonedWallClockUtcMs(candidate, timeZone);
    const diff = targetWallMs - observedWallMs;
    if (diff === 0) break;
    candidate += diff;
  }
  return candidate;
}

/**
 * Resolves exact UTC `start`, `endInclusive` (`23:59:59.999` local), and `endExclusive`
 * (next day midnight) instants for an ISO `YYYY-MM-DD` calendar date inside an explicit `timeZone`.
 */
export function getTimeZoneDayRange(dateOnly: string, timeZone: string): TimeZoneDayRange {
  assertValidTimeZone(timeZone);
  const { year, month, day } = parseDateOnly(dateOnly);

  const startMs = resolveZonedMidnightUtcMs(year, month, day, timeZone);
  const nextUtc = new Date(Date.UTC(year, month - 1, day + 1));
  const endExclusiveMs = resolveZonedMidnightUtcMs(
    nextUtc.getUTCFullYear(),
    nextUtc.getUTCMonth() + 1,
    nextUtc.getUTCDate(),
    timeZone,
  );

  return Object.freeze({
    date: dateOnly,
    endExclusive: new Date(endExclusiveMs),
    endInclusive: new Date(endExclusiveMs - 1),
    start: new Date(startMs),
    timeZone,
  });
}
