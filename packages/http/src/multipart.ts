import { BadRequestError, PayloadTooLargeError } from "./errors.js";

export interface MultipartFile {
  readonly contentType: string;
  readonly data: Buffer;
  readonly filename: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly name: string;
  readonly size: number;
}

export interface MultipartData {
  readonly fields: Readonly<Record<string, string | readonly string[]>>;
  readonly files: readonly MultipartFile[];
}

export interface MultipartOptions {
  readonly maxFields?: number | undefined;
  readonly maxFieldsSize?: number | undefined;
  readonly maxFileSize?: number | undefined;
  readonly maxFiles?: number | undefined;
  readonly maxTotalBytes?: number | undefined;
}

export const DEFAULT_MAX_MULTIPART_BYTES = 10_485_760; // 10 MB
export const DEFAULT_MAX_FILE_SIZE = 10_485_760; // 10 MB
export const DEFAULT_MAX_FIELDS_SIZE = 1_048_576; // 1 MB
export const DEFAULT_MAX_FIELDS = 1000;
export const DEFAULT_MAX_FILES = 10;

const BOUNDARY_REGEX = /^[0-9a-zA-Z'()+_,-./:=? ]{1,70}$/;

export function validateMultipartBoundary(boundary: string | undefined): string {
  if (typeof boundary !== "string" || boundary.trim().length === 0) {
    throw new BadRequestError("Missing boundary in multipart Content-Type header.", {
      code: "ROVIX_MULTIPART_MISSING_BOUNDARY",
    });
  }

  const cleanBoundary = boundary.trim();
  if (!BOUNDARY_REGEX.test(cleanBoundary)) {
    throw new BadRequestError("Invalid multipart boundary parameter.", {
      code: "ROVIX_MULTIPART_INVALID_BOUNDARY",
    });
  }

  return cleanBoundary;
}

export function sanitizeFilename(filename: string): string {
  // Strip null bytes and control chars
  let cleaned = "";
  for (let i = 0; i < filename.length; i += 1) {
    const code = filename.charCodeAt(i);
    const char = filename[i];
    if (code >= 32 && code !== 127 && char !== undefined) {
      cleaned += char;
    }
  }

  // Strip path traversal (both forward and backward slashes)
  const lastSlash = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (lastSlash !== -1) {
    cleaned = cleaned.slice(lastSlash + 1);
  }

  // Remove any remaining leading/trailing dots or spaces
  cleaned = cleaned.trim().replace(/^\.+/, "");

  return cleaned.length > 0 ? cleaned : "file";
}

function parseContentDisposition(header: string): {
  readonly filename?: string | undefined;
  readonly name: string;
} {
  const semicolonIndex = header.indexOf(";");
  if (semicolonIndex === -1) {
    return { name: "" };
  }

  const disposition = header.slice(0, semicolonIndex).trim().toLowerCase();
  if (disposition !== "form-data") {
    return { name: "" };
  }

  let name = "";
  let filename: string | undefined;

  const rest = header.slice(semicolonIndex + 1);
  const regex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([^;,\s]+))/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rest)) !== null) {
    const key = match[1]?.toLowerCase();
    const val = match[2] !== undefined ? match[2].replace(/\\"/g, '"') : (match[3] ?? "");

    if (key === "name") {
      name = val;
    } else if (key === "filename") {
      filename = val;
    }
  }

  return { filename, name };
}

export function parseMultipartBuffer(
  buffer: Buffer,
  boundary: string,
  options: MultipartOptions = {},
): MultipartData {
  const maxFields = options.maxFields ?? DEFAULT_MAX_FIELDS;
  const maxFieldsSize = options.maxFieldsSize ?? DEFAULT_MAX_FIELDS_SIZE;
  const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;

  const firstBoundary = Buffer.from(`--${boundary}`);
  const delimiter = Buffer.from(`\r\n--${boundary}`);

  let startIdx = buffer.indexOf(firstBoundary);
  if (startIdx === -1) {
    throw new BadRequestError("Malformed multipart payload: initial boundary not found.", {
      code: "ROVIX_MALFORMED_MULTIPART",
    });
  }

  startIdx += firstBoundary.length;

  // Check if initial boundary is also end boundary (--boundary--)
  if (
    startIdx + 2 <= buffer.length &&
    buffer[startIdx] === 45 && // '-'
    buffer[startIdx + 1] === 45 // '-'
  ) {
    return Object.freeze({
      fields: Object.freeze(Object.create(null) as Record<string, string | readonly string[]>),
      files: Object.freeze([]),
    });
  }

  // Skip trailing \r\n or \n after initial boundary
  if (startIdx + 2 <= buffer.length && buffer[startIdx] === 13 && buffer[startIdx + 1] === 10) {
    startIdx += 2;
  } else if (startIdx + 1 <= buffer.length && buffer[startIdx] === 10) {
    startIdx += 1;
  } else {
    throw new BadRequestError("Malformed multipart payload: invalid boundary terminator.", {
      code: "ROVIX_MALFORMED_MULTIPART",
    });
  }

  const fields = Object.create(null) as Record<string, string | string[]>;
  const files: MultipartFile[] = [];
  let totalFieldsSize = 0;
  let fieldCount = 0;
  let fileCount = 0;

  const headerSepCRLF = Buffer.from("\r\n\r\n");
  const headerSepLF = Buffer.from("\n\n");

  while (startIdx < buffer.length) {
    const nextDelim = buffer.indexOf(delimiter, startIdx);
    if (nextDelim === -1) {
      throw new BadRequestError("Malformed multipart payload: missing boundary delimiter.", {
        code: "ROVIX_MALFORMED_MULTIPART",
      });
    }

    // Locate header terminator within current part
    let sepIdx = buffer.indexOf(headerSepCRLF, startIdx);
    let sepLen = 4;
    if (sepIdx === -1 || sepIdx > nextDelim) {
      sepIdx = buffer.indexOf(headerSepLF, startIdx);
      sepLen = 2;
    }

    if (sepIdx === -1 || sepIdx > nextDelim) {
      throw new BadRequestError("Malformed multipart payload: headers terminator not found.", {
        code: "ROVIX_MALFORMED_MULTIPART",
      });
    }

    const headersRaw = buffer.subarray(startIdx, sepIdx).toString("utf8");
    const partBody = buffer.subarray(sepIdx + sepLen, nextDelim);

    // Parse part headers
    const partHeaders = Object.create(null) as Record<string, string>;
    const lines = headersRaw.split(/\r?\n/);
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon !== -1) {
        const key = line.slice(0, colon).trim().toLowerCase();
        const value = line.slice(colon + 1).trim();
        if (key.length > 0 && key !== "__proto__" && key !== "constructor" && key !== "prototype") {
          partHeaders[key] = value;
        }
      }
    }

    const contentDisposition = partHeaders["content-disposition"] ?? "";
    const { filename, name } = parseContentDisposition(contentDisposition);

    if (filename !== undefined) {
      // File part
      fileCount += 1;
      if (fileCount > maxFiles) {
        throw new BadRequestError(
          `Exceeded maximum number of multipart files (${String(maxFiles)}).`,
          { code: "ROVIX_MULTIPART_MAX_FILES_EXCEEDED" },
        );
      }

      if (partBody.byteLength > maxFileSize) {
        throw new PayloadTooLargeError(
          `Multipart file "${name}" exceeded maximum size of ${String(maxFileSize)} bytes.`,
          { code: "ROVIX_BODY_TOO_LARGE" },
        );
      }

      const cleanFilename = sanitizeFilename(filename);
      const contentType = partHeaders["content-type"] ?? "application/octet-stream";

      files.push(
        Object.freeze({
          contentType,
          data: Buffer.from(partBody), // create owned buffer copy for safety
          filename: cleanFilename,
          headers: Object.freeze(partHeaders),
          name,
          size: partBody.byteLength,
        }),
      );
    } else if (
      name.length > 0 &&
      name !== "__proto__" &&
      name !== "constructor" &&
      name !== "prototype"
    ) {
      // Form field part
      fieldCount += 1;
      if (fieldCount > maxFields) {
        throw new BadRequestError(
          `Exceeded maximum number of multipart fields (${String(maxFields)}).`,
          { code: "ROVIX_MULTIPART_MAX_FIELDS_EXCEEDED" },
        );
      }

      totalFieldsSize += partBody.byteLength;
      if (totalFieldsSize > maxFieldsSize) {
        throw new PayloadTooLargeError(
          `Multipart fields exceeded maximum total size of ${String(maxFieldsSize)} bytes.`,
          { code: "ROVIX_BODY_TOO_LARGE" },
        );
      }

      const fieldValue = partBody.toString("utf8");
      const existing = fields[name];
      if (existing === undefined) {
        fields[name] = fieldValue;
      } else if (Array.isArray(existing)) {
        existing.push(fieldValue);
      } else {
        fields[name] = [existing, fieldValue];
      }
    }

    // Check delimiter continuation
    const afterDelim = nextDelim + delimiter.length;
    if (
      afterDelim + 2 <= buffer.length &&
      buffer[afterDelim] === 45 && // '-'
      buffer[afterDelim + 1] === 45 // '-'
    ) {
      // End delimiter -- reached
      break;
    }

    if (
      afterDelim + 2 <= buffer.length &&
      buffer[afterDelim] === 13 &&
      buffer[afterDelim + 1] === 10
    ) {
      startIdx = afterDelim + 2;
    } else if (afterDelim + 1 <= buffer.length && buffer[afterDelim] === 10) {
      startIdx = afterDelim + 1;
    } else {
      startIdx = afterDelim;
    }
  }

  for (const key of Object.keys(fields)) {
    const val = fields[key];
    if (Array.isArray(val)) {
      Object.freeze(val);
    }
  }

  return Object.freeze({
    fields: Object.freeze(fields as Record<string, string | readonly string[]>),
    files: Object.freeze(files),
  });
}
