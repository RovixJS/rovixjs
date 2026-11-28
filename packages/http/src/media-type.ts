export interface ParsedMediaType {
  readonly essence: string;
  readonly parameters: Readonly<Record<string, string>>;
  readonly type: string;
}

const emptyParameters: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null) as Record<string, string>,
);

export function parseMediaType(headerValue: string | undefined): ParsedMediaType | undefined {
  if (typeof headerValue !== "string") {
    return undefined;
  }

  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const semicolonIndex = trimmed.indexOf(";");
  const rawEssence = semicolonIndex === -1 ? trimmed : trimmed.slice(0, semicolonIndex);
  const essence = rawEssence.trim().toLowerCase();

  if (essence.length === 0 || !essence.includes("/")) {
    return undefined;
  }

  if (semicolonIndex === -1) {
    return Object.freeze({
      essence,
      parameters: emptyParameters,
      type: essence,
    });
  }

  const parameters = Object.create(null) as Record<string, string>;
  const rest = trimmed.slice(semicolonIndex + 1);
  let index = 0;

  while (index < rest.length) {
    // Skip leading semicolons and whitespace
    while (
      index < rest.length &&
      (rest[index] === ";" || rest[index] === " " || rest[index] === "\t")
    ) {
      index += 1;
    }

    if (index >= rest.length) {
      break;
    }

    // Find equal sign
    const eqIndex = rest.indexOf("=", index);
    if (eqIndex === -1) {
      break;
    }

    const key = rest.slice(index, eqIndex).trim().toLowerCase();
    index = eqIndex + 1;

    // Skip whitespace after equal sign
    while (index < rest.length && (rest[index] === " " || rest[index] === "\t")) {
      index += 1;
    }

    if (index >= rest.length) {
      if (key.length > 0 && key !== "__proto__" && key !== "constructor" && key !== "prototype") {
        parameters[key] = "";
      }
      break;
    }

    let value = "";
    if (rest[index] === '"') {
      // Quoted string parameter
      index += 1;
      let escaped = false;
      while (index < rest.length) {
        const char = rest[index];
        if (char === undefined) {
          break;
        }
        if (escaped) {
          value += char;
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          index += 1;
          break;
        } else {
          value += char;
        }
        index += 1;
      }
      // Skip trailing chars until semicolon or end
      while (index < rest.length && rest[index] !== ";") {
        index += 1;
      }
    } else {
      // Token parameter
      const nextSemi = rest.indexOf(";", index);
      if (nextSemi === -1) {
        value = rest.slice(index).trim();
        index = rest.length;
      } else {
        value = rest.slice(index, nextSemi).trim();
        index = nextSemi + 1;
      }
    }

    if (key.length > 0 && key !== "__proto__" && key !== "constructor" && key !== "prototype") {
      parameters[key] = value;
    }
  }

  return Object.freeze({
    essence,
    parameters: Object.freeze(parameters),
    type: essence,
  });
}

export function isJsonMediaType(essence: string): boolean {
  return essence === "application/json" || essence.endsWith("+json");
}

export function isUrlEncodedMediaType(essence: string): boolean {
  return essence === "application/x-www-form-urlencoded";
}

export function isTextMediaType(essence: string): boolean {
  return essence.startsWith("text/");
}

export function isMultipartMediaType(essence: string): boolean {
  return essence === "multipart/form-data";
}
