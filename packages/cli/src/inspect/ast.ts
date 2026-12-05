export type TokenKind = "ident" | "string" | "template" | "number" | "regex" | "punct";

export interface SourceToken {
  readonly kind: TokenKind;
  readonly value: string;
  readonly raw: string;
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly column: number;
  readonly hasInterpolation?: boolean | undefined;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "default",
  "delete",
  "void",
  "typeof",
  "await",
  "yield",
  "new",
  "in",
  "of",
  "instanceof",
  "else",
  "do",
]);

const REGEX_PRECEDING_PUNCT = new Set([
  "(",
  "[",
  "{",
  ":",
  ";",
  ",",
  "=",
  "==",
  "===",
  "!=",
  "!==",
  "=>",
  "?",
  "&&",
  "||",
  "??",
  "!",
  "~",
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "<",
  "<=",
  ">",
  ">=",
  "...",
]);

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentContinue(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function canStartRegex(prev: SourceToken | undefined): boolean {
  if (prev === undefined) return true;
  if (prev.kind === "ident") {
    return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  }
  if (prev.kind === "punct") {
    return REGEX_PRECEDING_PUNCT.has(prev.value);
  }
  return false;
}

/**
 * Zero-dependency TypeScript / JavaScript lexer preserving exact 1-based line/column positions.
 * Skips line and block comments cleanly while tracking template literal `${...}` interpolations.
 */
export function tokenizeSource(content: string): readonly SourceToken[] {
  const tokens: SourceToken[] = [];
  const len = content.length;
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const advancePos = (ch: string): void => {
    if (ch === "\n") {
      line++;
      lineStart = i + 1;
    }
    i++;
  };

  while (i < len) {
    const ch = content[i] ?? "";
    const code = content.charCodeAt(i);

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advancePos(ch);
      continue;
    }

    const next = content[i + 1] ?? "";

    // Line comment // ...
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && content[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len) {
        if (content[i] === "*" && content[i + 1] === "/") {
          i += 2;
          break;
        }
        advancePos(content[i] ?? "");
      }
      continue;
    }

    const tokenStart = i;
    const tokenLine = line;
    const tokenCol = i - lineStart + 1;

    // Regex literal
    if (ch === "/" && canStartRegex(tokens[tokens.length - 1])) {
      i++;
      let inClass = false;
      let escaped = false;
      while (i < len) {
        const rc = content[i] ?? "";
        if (escaped) {
          escaped = false;
          i++;
          continue;
        }
        if (rc === "\\") {
          escaped = true;
          i++;
          continue;
        }
        if (rc === "[" && !inClass) {
          inClass = true;
          i++;
          continue;
        }
        if (rc === "]" && inClass) {
          inClass = false;
          i++;
          continue;
        }
        if (rc === "/" && !inClass) {
          i++;
          break;
        }
        if (rc === "\n") {
          break;
        }
        i++;
      }
      while (i < len && isIdentStart(content.charCodeAt(i))) {
        i++;
      }
      const raw = content.slice(tokenStart, i);
      tokens.push({
        column: tokenCol,
        end: i,
        kind: "regex",
        line: tokenLine,
        raw,
        start: tokenStart,
        value: raw,
      });
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let val = "";
      let escaped = false;
      while (i < len) {
        const sc = content[i] ?? "";
        if (escaped) {
          val += sc;
          escaped = false;
          advancePos(sc);
          continue;
        }
        if (sc === "\\") {
          escaped = true;
          i++;
          continue;
        }
        if (sc === quote) {
          i++;
          break;
        }
        val += sc;
        advancePos(sc);
      }
      tokens.push({
        column: tokenCol,
        end: i,
        kind: "string",
        line: tokenLine,
        raw: content.slice(tokenStart, i),
        start: tokenStart,
        value: val,
      });
      continue;
    }

    // Template literal `...` with nested ${...} balance tracking
    if (ch === "`") {
      i++;
      let val = "";
      let hasInterpolation = false;
      let escaped = false;

      while (i < len) {
        const tc = content[i] ?? "";
        if (escaped) {
          val += tc;
          escaped = false;
          advancePos(tc);
          continue;
        }
        if (tc === "\\") {
          escaped = true;
          i++;
          continue;
        }
        if (tc === "`") {
          i++;
          break;
        }
        if (tc === "$" && content[i + 1] === "{") {
          hasInterpolation = true;
          val += "${";
          i += 2;
          let depth = 1;
          let innerSingle = false;
          let innerDouble = false;
          let innerEscaped = false;
          while (i < len && depth > 0) {
            const ic = content[i] ?? "";
            if (innerEscaped) {
              val += ic;
              innerEscaped = false;
              advancePos(ic);
              continue;
            }
            if ((innerSingle || innerDouble) && ic === "\\") {
              val += ic;
              innerEscaped = true;
              i++;
              continue;
            }
            if (!innerDouble && ic === "'") {
              innerSingle = !innerSingle;
            } else if (!innerSingle && ic === '"') {
              innerDouble = !innerDouble;
            } else if (!innerSingle && !innerDouble) {
              if (ic === "{") depth++;
              else if (ic === "}") depth--;
            }
            val += ic;
            advancePos(ic);
          }
          continue;
        }
        val += tc;
        advancePos(tc);
      }

      tokens.push({
        column: tokenCol,
        end: i,
        hasInterpolation,
        kind: "template",
        line: tokenLine,
        raw: content.slice(tokenStart, i),
        start: tokenStart,
        value: val,
      });
      continue;
    }

    // Identifiers / keywords
    if (isIdentStart(code)) {
      i++;
      while (i < len && isIdentContinue(content.charCodeAt(i))) {
        i++;
      }
      const val = content.slice(tokenStart, i);
      tokens.push({
        column: tokenCol,
        end: i,
        kind: "ident",
        line: tokenLine,
        raw: val,
        start: tokenStart,
        value: val,
      });
      continue;
    }

    // Numbers
    if ((code >= 48 && code <= 57) || (ch === "." && next >= "0" && next <= "9")) {
      i++;
      while (i < len) {
        const nc = content[i] ?? "";
        const nCode = content.charCodeAt(i);
        if (isIdentContinue(nCode) || nc === ".") {
          i++;
        } else {
          break;
        }
      }
      const val = content.slice(tokenStart, i);
      tokens.push({
        column: tokenCol,
        end: i,
        kind: "number",
        line: tokenLine,
        raw: val,
        start: tokenStart,
        value: val,
      });
      continue;
    }

    // Multi-character operators / punctuation
    const three = content.slice(i, i + 3);
    if (three === "===" || three === "!==" || three === "..." || three === "??=") {
      i += 3;
      tokens.push({
        column: tokenCol,
        end: i,
        kind: "punct",
        line: tokenLine,
        raw: three,
        start: tokenStart,
        value: three,
      });
      continue;
    }

    const two = content.slice(i, i + 2);
    if (
      two === "=>" ||
      two === "==" ||
      two === "!=" ||
      two === "<=" ||
      two === ">=" ||
      two === "&&" ||
      two === "||" ||
      two === "??" ||
      two === "?." ||
      two === "::"
    ) {
      i += 2;
      tokens.push({
        column: tokenCol,
        end: i,
        kind: "punct",
        line: tokenLine,
        raw: two,
        start: tokenStart,
        value: two,
      });
      continue;
    }

    // Single-character punctuation
    i++;
    tokens.push({
      column: tokenCol,
      end: i,
      kind: "punct",
      line: tokenLine,
      raw: ch,
      start: tokenStart,
      value: ch,
    });
  }

  return tokens;
}

const MATCHING_CLOSE: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "<": ">",
};

/**
 * Finds the matching closing delimiter `( )`, `[ ]`, `{ }`, or `< >` token index.
 */
export function findMatchingDelimiter(tokens: readonly SourceToken[], openIdx: number): number {
  const openToken = tokens[openIdx];
  if (openToken === undefined || openToken.kind !== "punct") return -1;
  const open = openToken.value;
  const close = MATCHING_CLOSE[open];
  if (close === undefined) return -1;

  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === undefined || tok.kind !== "punct") continue;
    if (tok.value === open) {
      depth++;
    } else if (tok.value === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export interface TokenSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Splits comma-separated spans inside `( ... )` or `[ ... ]` boundaries cleanly.
 */
export function splitTopLevelCommaSpans(
  tokens: readonly SourceToken[],
  innerStart: number,
  innerEnd: number,
): readonly TokenSpan[] {
  const spans: TokenSpan[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let spanStart = innerStart;

  for (let i = innerStart; i < innerEnd; i++) {
    const tok = tokens[i];
    if (tok === undefined || tok.kind !== "punct") continue;
    if (tok.value === "(") parenDepth++;
    else if (tok.value === ")" && parenDepth > 0) parenDepth--;
    else if (tok.value === "[") bracketDepth++;
    else if (tok.value === "]" && bracketDepth > 0) bracketDepth--;
    else if (tok.value === "{") braceDepth++;
    else if (tok.value === "}" && braceDepth > 0) braceDepth--;
    else if (tok.value === "," && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      if (i > spanStart) {
        spans.push({ end: i, start: spanStart });
      }
      spanStart = i + 1;
    }
  }

  if (innerEnd > spanStart) {
    spans.push({ end: innerEnd, start: spanStart });
  }

  return spans;
}

export interface ParsedObjectProperty {
  readonly key: string;
  readonly keyToken: SourceToken;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly isMethod: boolean;
  readonly methodParenIdx?: number | undefined;
  readonly methodBraceIdx?: number | undefined;
}

/**
 * Reads top-level properties from an object literal `{ ... }` token range.
 * Handles string keys, identifier keys, shorthand properties, and method syntax `routes(r) { ... }`.
 */
export function readObjectLiteralProperties(
  tokens: readonly SourceToken[],
  openBraceIdx: number,
  closeBraceIdx: number,
): readonly ParsedObjectProperty[] {
  const spans = splitTopLevelCommaSpans(tokens, openBraceIdx + 1, closeBraceIdx);
  const props: ParsedObjectProperty[] = [];

  for (const span of spans) {
    const first = tokens[span.start];
    if (first === undefined) continue;

    // Skip spread elements `{ ...other }`
    if (first.kind === "punct" && first.value === "...") continue;

    // Optional async modifier for method shorthand: `async routes(r) { ... }`
    let keyIdx = span.start;
    if (first.kind === "ident" && first.value === "async") {
      const nextTok = tokens[span.start + 1];
      if (nextTok !== undefined && nextTok.kind === "ident") {
        keyIdx = span.start + 1;
      }
    }

    const keyTok = tokens[keyIdx];
    if (keyTok === undefined) continue;
    if (keyTok.kind !== "ident" && keyTok.kind !== "string" && keyTok.kind !== "template") {
      continue;
    }

    const key = keyTok.value;
    const afterKey = tokens[keyIdx + 1];

    // Key: value
    if (afterKey !== undefined && afterKey.kind === "punct" && afterKey.value === ":") {
      const valueStart = keyIdx + 2;
      if (valueStart < span.end) {
        props.push({
          isMethod: false,
          key,
          keyToken: keyTok,
          valueEnd: span.end,
          valueStart,
        });
      }
      continue;
    }

    // Method shorthand: key(params) { ... }
    if (afterKey !== undefined && afterKey.kind === "punct" && afterKey.value === "(") {
      const closeParen = findMatchingDelimiter(tokens, keyIdx + 1);
      if (closeParen !== -1 && closeParen < span.end) {
        let braceIdx = closeParen + 1;
        // Skip optional return type `: ReturnType` before `{`
        while (braceIdx < span.end) {
          const bt = tokens[braceIdx];
          if (bt !== undefined && bt.kind === "punct" && bt.value === "{") {
            break;
          }
          braceIdx++;
        }
        const braceTok = tokens[braceIdx];
        if (braceTok !== undefined && braceTok.kind === "punct" && braceTok.value === "{") {
          props.push({
            isMethod: true,
            key,
            keyToken: keyTok,
            methodBraceIdx: braceIdx,
            methodParenIdx: keyIdx + 1,
            valueEnd: span.end,
            valueStart: keyIdx + 1,
          });
          continue;
        }
      }
    }

    // Shorthand property: `{ providers }`
    if (keyTok.kind === "ident" && keyIdx + 1 === span.end) {
      props.push({
        isMethod: false,
        key,
        keyToken: keyTok,
        valueEnd: keyIdx + 1,
        valueStart: keyIdx,
      });
    }
  }

  return props;
}

/**
 * Strips trailing TypeScript `as ...` or `satisfies ...` casts from an expression token range.
 */
export function trimTrailingTypeAssertion(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
): number {
  let depth = 0;
  for (let i = start; i < end; i++) {
    const tok = tokens[i];
    if (tok === undefined) break;
    if (tok.kind === "punct") {
      if (tok.value === "(" || tok.value === "[" || tok.value === "{") depth++;
      else if ((tok.value === ")" || tok.value === "]" || tok.value === "}") && depth > 0) depth--;
    } else if (
      depth === 0 &&
      tok.kind === "ident" &&
      (tok.value === "as" || tok.value === "satisfies")
    ) {
      return i;
    }
  }
  return end;
}

/**
 * Resolves a string expression or string identifier constant from a token range.
 */
export function resolveStringExpression(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  stringConsts: ReadonlyMap<string, string>,
): string | undefined {
  const effectiveEnd = trimTrailingTypeAssertion(tokens, start, end);
  if (effectiveEnd <= start) return undefined;

  // Handle simple concatenation: A + B + C
  let out = "";
  let idx = start;
  let expectTerm = true;

  while (idx < effectiveEnd) {
    const tok = tokens[idx];
    if (tok === undefined) break;

    if (expectTerm) {
      if (tok.kind === "string") {
        out += tok.value;
        idx++;
        expectTerm = false;
        continue;
      }
      if (tok.kind === "template") {
        if (!tok.hasInterpolation) {
          out += tok.value;
          idx++;
          expectTerm = false;
          continue;
        }
        // Resolve `${IDENT}` interpolations when every placeholder exists in stringConsts
        const resolved = tok.value.replace(/\$\{([^}]+)\}/g, (_, expr: string) => {
          const key = expr.trim();
          const sub = stringConsts.get(key);
          if (sub !== undefined) return sub;
          return `:${key}`;
        });
        out += resolved;
        idx++;
        expectTerm = false;
        continue;
      }
      if (tok.kind === "ident") {
        const val = stringConsts.get(tok.value);
        if (val !== undefined) {
          out += val;
          idx++;
          expectTerm = false;
          continue;
        }
      }
      return undefined;
    }

    if (tok.kind === "punct" && tok.value === "+") {
      idx++;
      expectTerm = true;
      continue;
    }
    return undefined;
  }

  return expectTerm ? undefined : out;
}

/**
 * Extracts string literals or identifier names from an array literal or single expression.
 */
export function extractNamesFromExpression(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  stringConsts: ReadonlyMap<string, string>,
): readonly string[] {
  const first = tokens[start];
  if (first === undefined || start >= end) return [];

  if (first.kind === "punct" && first.value === "[") {
    const close = findMatchingDelimiter(tokens, start);
    if (close === -1 || close >= end) return [];
    const spans = splitTopLevelCommaSpans(tokens, start + 1, close);
    const results: string[] = [];
    for (const span of spans) {
      const s = resolveStringExpression(tokens, span.start, span.end, stringConsts);
      if (s !== undefined) {
        results.push(s);
        continue;
      }
      const head = tokens[span.start];
      if (head !== undefined && head.kind === "ident") {
        results.push(head.value);
      }
    }
    return results;
  }

  const single = resolveStringExpression(tokens, start, end, stringConsts);
  if (single !== undefined) return [single];
  if (first.kind === "ident") return [first.value];
  return [];
}

/**
 * Extracts route parameter names (`:id`, `*rest`, `{id}`) from a route path.
 */
export function extractRouteParamsFromPath(fullPath: string): readonly string[] {
  const params: string[] = [];
  const segments = fullPath.split("/");
  for (const segment of segments) {
    if (segment.startsWith(":") && segment.length > 1) {
      const name = segment.slice(1).replace(/[?*+].*$/, "");
      if (name.length > 0) params.push(name);
    } else if (segment.startsWith("*") && segment.length > 1) {
      const name = segment.slice(1);
      if (name.length > 0) params.push(name);
    } else if (segment === "*") {
      params.push("*");
    } else if (segment.startsWith("{") && segment.endsWith("}") && segment.length > 2) {
      params.push(segment.slice(1, -1));
    }
  }
  return params;
}
