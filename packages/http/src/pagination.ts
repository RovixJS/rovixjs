export interface PaginationInput {
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly limit?: number | undefined;
  readonly defaultPageSize?: number | undefined;
  readonly maxPageSize?: number | undefined;
}

export interface NormalizedPagination {
  readonly page: number;
  readonly pageSize: number;
  readonly offset: number;
}

export interface PaginationMeta {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly totalPages: number;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly pagination: PaginationMeta;
}

function clampPositiveInt(value: number | undefined, fallback: number, max?: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const truncated = Math.trunc(value);
  if (truncated < 1) {
    return 1;
  }
  if (max !== undefined && truncated > max) {
    return max;
  }
  return truncated;
}

/**
 * Normalizes page & pageSize/limit inputs into clamped positive integers and SQL/offset values.
 */
export function normalizePagination(input: PaginationInput = {}): NormalizedPagination {
  const defaultPageSize = clampPositiveInt(input.defaultPageSize, 20);
  const maxPageSize = clampPositiveInt(input.maxPageSize, 100);
  const effectiveDefault = Math.min(defaultPageSize, maxPageSize);
  const requestedPageSize = input.pageSize ?? input.limit;

  const page = clampPositiveInt(input.page, 1);
  const pageSize =
    requestedPageSize !== undefined
      ? clampPositiveInt(requestedPageSize, effectiveDefault, maxPageSize)
      : effectiveDefault;

  return Object.freeze({
    offset: (page - 1) * pageSize,
    page,
    pageSize,
  });
}

/**
 * Parses URL query parameter records (`page`, `pageSize`, or `limit`) into normalized pagination.
 */
export function parsePaginationQuery(
  query: Readonly<Record<string, unknown>>,
  options?: Pick<PaginationInput, "defaultPageSize" | "maxPageSize">,
): NormalizedPagination {
  const parseNumeric = (raw: unknown): number | undefined => {
    if (typeof raw === "number") return raw;
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length === 0) return undefined;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    if (Array.isArray(raw) && raw.length > 0) {
      return parseNumeric(raw[0]);
    }
    return undefined;
  };

  return normalizePagination({
    defaultPageSize: options?.defaultPageSize,
    limit: parseNumeric(query["limit"]),
    maxPageSize: options?.maxPageSize,
    page: parseNumeric(query["page"]),
    pageSize: parseNumeric(query["pageSize"] ?? query["perPage"]),
  });
}

/**
 * Builds canonical pagination metadata.
 * When `total` is 0, `totalPages` is guaranteed to be `0` and both `hasNextPage` and
 * `hasPreviousPage` are `false`.
 */
export function createPaginationMeta(
  total: number,
  page: number,
  pageSize: number,
): PaginationMeta {
  const safePageSize = clampPositiveInt(pageSize, 20);
  const safePage = clampPositiveInt(page, 1);
  const safeTotal = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 0;

  if (safeTotal === 0) {
    return Object.freeze({
      hasNextPage: false,
      hasPreviousPage: false,
      page: safePage,
      pageSize: safePageSize,
      total: 0,
      totalPages: 0,
    });
  }

  const totalPages = Math.ceil(safeTotal / safePageSize);
  const hasNextPage = safePage < totalPages;
  const hasPreviousPage = safePage > 1 && safePage <= totalPages + 1;

  return Object.freeze({
    hasNextPage,
    hasPreviousPage,
    page: safePage,
    pageSize: safePageSize,
    total: safeTotal,
    totalPages,
  });
}

/**
 * Packages fetched page items alongside standardized `PaginationMeta`.
 */
export function paginate<T>(
  items: readonly T[],
  total: number,
  pagination: Pick<NormalizedPagination, "page" | "pageSize">,
): PaginatedResult<T> {
  return Object.freeze({
    items: Object.freeze([...items]),
    pagination: createPaginationMeta(total, pagination.page, pagination.pageSize),
  });
}
