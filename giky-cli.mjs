#!/usr/bin/env node
/**
 * giky — Official zero-dependency CLI & local non-blocking Stdio MCP server for GikyAPI.
 *
 * Requirements: Node.js 18+ (zero external runtime dependencies).
 * Docs: https://gikyapi.com/docs/client-libraries/
 *
 * Exit codes:
 *   0 — Success
 *   1 — API / network / runtime / task-failed error
 *   2 — Local validation / CLI usage / unsafe output path error
 *   3 — Budget fuse (--max-usd / GIKY_MAX_USD) blocked before submit (zero spend)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

export const CLI_VERSION = "1.0.0";
export const USER_AGENT = "giky-cli/1.0";
export const DEFAULT_BASE_URL = "https://gikyapi.com";

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_VALIDATION = 2;
export const EXIT_BUDGET = 3;

export const MCP_INLINE_WAIT_MS_DEFAULT = 20_000;
export const MCP_POLL_INTERVAL_MS_DEFAULT = 2_000;
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MiB

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

export class CliError extends Error {
  constructor(message, exitCode = EXIT_ERROR, { code = "cli_error", details = null } = {}) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Secret redaction & credentials management
// ---------------------------------------------------------------------------

export function sanitizeSecret(text, secret) {
  const str = String(text ?? "");
  if (!secret || typeof secret !== "string" || secret.length < 6) return str;
  return str.split(secret).join("[REDACTED]");
}

export function getHomeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

export function getCredentialsPath(env = process.env) {
  if (env.GIKY_CONFIG_PATH && env.GIKY_CONFIG_PATH.trim()) {
    return path.resolve(env.GIKY_CONFIG_PATH.trim());
  }
  const configRoot =
    env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim()
      ? path.resolve(env.XDG_CONFIG_HOME.trim())
      : path.join(getHomeDir(env), ".config");
  return path.join(configRoot, "giky", "credentials.json");
}

export function readCredentials(env = process.env) {
  const credPath = getCredentialsPath(env);
  try {
    const raw = fs.readFileSync(credPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function saveCredentials({ apiKey, baseUrl }, env = process.env) {
  const credPath = getCredentialsPath(env);
  const dir = path.dirname(credPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod.
  }
  const payload = JSON.stringify(
    {
      api_key: apiKey,
      base_url: baseUrl,
      saved_at: new Date().toISOString(),
    },
    null,
    2,
  ) + "\n";

  const tmpPath = path.join(dir, `.credentials.${process.pid}.${crypto.randomUUID()}.tmp`);
  fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {}
  fs.renameSync(tmpPath, credPath);
  try {
    fs.chmodSync(credPath, 0o600);
  } catch {}
  return { path: credPath };
}

export function resolveBaseUrl(flagBaseUrl, env = process.env) {
  const creds = readCredentials(env);
  const raw =
    (typeof flagBaseUrl === "string" && flagBaseUrl.trim()) ||
    (typeof env.GIKY_BASE_URL === "string" && env.GIKY_BASE_URL.trim()) ||
    (typeof env.GIKY_API_BASE_URL === "string" && env.GIKY_API_BASE_URL.trim()) ||
    (typeof env.GIKY_API_URL === "string" && env.GIKY_API_URL.trim()) ||
    (typeof env.AI_API_BASE_URL === "string" && env.AI_API_BASE_URL.trim()) ||
    (typeof creds.base_url === "string" && creds.base_url.trim()) ||
    DEFAULT_BASE_URL;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError(`Invalid base URL: ${raw}`, EXIT_VALIDATION, { code: "invalid_base_url" });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new CliError(`Base URL must use https:// or http:// (got ${parsed.protocol})`, EXIT_VALIDATION, {
      code: "invalid_base_url",
    });
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function resolveApiKey(env = process.env) {
  if (typeof env.GIKY_API_KEY === "string" && env.GIKY_API_KEY.trim()) {
    return env.GIKY_API_KEY.trim();
  }
  if (typeof env.AI_API_KEY === "string" && env.AI_API_KEY.trim()) {
    return env.AI_API_KEY.trim();
  }
  const creds = readCredentials(env);
  if (typeof creds.api_key === "string" && creds.api_key.trim()) {
    return creds.api_key.trim();
  }
  return "";
}

function requireApiKey(env = process.env) {
  const key = resolveApiKey(env);
  if (!key) {
    throw new CliError(
      "Missing GikyAPI key. Run `giky login` or set the GIKY_API_KEY environment variable.",
      EXIT_VALIDATION,
      { code: "missing_api_key" },
    );
  }
  return key;
}

// ---------------------------------------------------------------------------
// Micro-USD arithmetic & pricing estimation (matches backend route-selection.mjs)
// ---------------------------------------------------------------------------

export function usdToMicros(raw, label = "USD amount") {
  if (raw === null || raw === undefined || raw === "") {
    throw new CliError(`Invalid ${label}: value is empty`, EXIT_VALIDATION, { code: "invalid_usd" });
  }
  let str;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      throw new CliError(`Invalid ${label}: ${raw}`, EXIT_VALIDATION, { code: "invalid_usd" });
    }
    str = raw.toFixed(6);
  } else if (typeof raw === "string") {
    str = raw.trim();
    if (!/^\d+(?:\.\d+)?$/.test(str)) {
      throw new CliError(`Invalid ${label}: "${raw}" (expected a non-negative decimal number)`, EXIT_VALIDATION, {
        code: "invalid_usd",
      });
    }
  } else {
    throw new CliError(`Invalid ${label}`, EXIT_VALIDATION, { code: "invalid_usd" });
  }
  const [whole, fracRaw = ""] = str.split(".");
  if (fracRaw.length > 6) {
    // Round conservatively upward on sub-micro fractions for costs or truncate cleanly.
    const padded = fracRaw.slice(0, 6);
    const extra = /[1-9]/.test(fracRaw.slice(6)) ? 1n : 0n;
    return BigInt(whole) * 1_000_000n + BigInt(padded) + extra;
  }
  return BigInt(whole) * 1_000_000n + BigInt(fracRaw.padEnd(6, "0"));
}

export function microsToUsdFixed(micros) {
  const n = BigInt(micros);
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0");
  return `${whole}.${frac}`;
}

export function microsToDisplay(micros) {
  const fixed = microsToUsdFixed(micros);
  const [whole, frac] = fixed.split(".");
  const trimmed = frac.replace(/0+$/, "");
  const padded = trimmed.length < 2 ? trimmed.padEnd(2, "0") : trimmed;
  return `$${whole}.${padded}`;
}

export function microsToCredits(micros) {
  // $1 = 100 credits -> 1_000_000 micros = 100 credits -> 1 credit = 10_000 micros
  return Number((Number(micros) / 10_000).toFixed(4));
}

export function countInputImages(input) {
  return ["image_urls", "last_image_urls", "keyframe_urls"].reduce(
    (sum, key) => sum + (Array.isArray(input?.[key]) ? input[key].length : 0),
    0,
  );
}

export function estimateTaskCost(model, operation, input) {
  const prices = Array.isArray(model?.prices) ? model.prices : [];
  const opSchema = model?.parameters?.[operation] || {};
  const props = opSchema.properties || {};
  const hasResolutionProp = Object.prototype.hasOwnProperty.call(props, "resolution");

  const durationEnum = Array.isArray(props.duration_seconds?.enum) ? props.duration_seconds.enum : null;
  const maxSchemaDuration =
    durationEnum && durationEnum.length > 0
      ? Math.max(...durationEnum.filter((d) => Number.isInteger(d) && d > 0))
      : Number.isInteger(props.duration_seconds?.maximum)
        ? props.duration_seconds.maximum
        : null;

  const matching = prices.filter((p) => {
    if (p.operation && p.operation !== operation) return false;
    if (
      p.resolution &&
      p.resolution !== "default" &&
      input?.resolution !== undefined &&
      p.resolution !== input.resolution
    ) {
      return false;
    }
    if (
      p.resolution &&
      p.resolution !== "default" &&
      input?.resolution === undefined &&
      hasResolutionProp
    ) {
      // Resolution not supplied (possibly optional); keep as candidate for conservative upper bound.
    }
    if (
      typeof p.duration === "number" &&
      p.duration > 0 &&
      input?.duration_seconds !== undefined &&
      p.duration !== input.duration_seconds
    ) {
      return false;
    }
    const when = p.when && typeof p.when === "object" ? p.when : {};
    for (const [wk, wv] of Object.entries(when)) {
      if (input?.[wk] !== undefined && input[wk] !== wv) return false;
    }
    return true;
  });

  if (matching.length === 0) {
    return {
      matched: false,
      matchedCount: 0,
      minMicros: null,
      maxMicros: null,
      minUsd: null,
      maxUsd: null,
      minCredits: null,
      maxCredits: null,
      breakdown: null,
    };
  }

  let minMicros = null;
  let maxMicros = null;
  let maxRow = null;
  let maxUnits = 1;
  let maxImageFeeMicros = 0n;
  let maxBaseMicros = 0n;

  const imgCount = countInputImages(input);

  for (const row of matching) {
    let amountMicros;
    try {
      amountMicros = usdToMicros(row.amount, "catalog price");
    } catch {
      continue;
    }
    let units = 1;
    if (row.unit === "second") {
      if (Number.isInteger(input?.duration_seconds) && input.duration_seconds > 0) {
        units = input.duration_seconds;
      } else if (Number.isInteger(row.duration) && row.duration > 0) {
        units = row.duration;
      } else if (maxSchemaDuration) {
        units = maxSchemaDuration;
      } else {
        continue;
      }
    }
    const baseMicros = amountMicros * BigInt(units);
    let imageFeeMicros = 0n;
    if (row.inputImageFee && typeof row.inputImageFee.amount === "string") {
      const feeUnit = usdToMicros(row.inputImageFee.amount, "inputImageFee");
      const freeCount = Number.isInteger(row.inputImageFee.free) ? row.inputImageFee.free : 0;
      const billableImages = Math.max(0, imgCount - freeCount);
      imageFeeMicros = feeUnit * BigInt(billableImages);
    }
    const totalMicros = baseMicros + imageFeeMicros;
    if (minMicros === null || totalMicros < minMicros) minMicros = totalMicros;
    if (maxMicros === null || totalMicros > maxMicros) {
      maxMicros = totalMicros;
      maxRow = row;
      maxUnits = units;
      maxBaseMicros = baseMicros;
      maxImageFeeMicros = imageFeeMicros;
    }
  }

  if (maxMicros === null) {
    return {
      matched: false,
      matchedCount: 0,
      minMicros: null,
      maxMicros: null,
      minUsd: null,
      maxUsd: null,
      minCredits: null,
      maxCredits: null,
      breakdown: null,
    };
  }

  return {
    matched: true,
    matchedCount: matching.length,
    minMicros,
    maxMicros,
    minUsd: microsToUsdFixed(minMicros),
    maxUsd: microsToUsdFixed(maxMicros),
    minCredits: microsToCredits(minMicros),
    maxCredits: microsToCredits(maxMicros),
    breakdown: {
      unit: maxRow.unit,
      unit_rate_usd: maxRow.amount,
      units: maxUnits,
      resolution: maxRow.resolution,
      base_usd: microsToUsdFixed(maxBaseMicros),
      input_images: imgCount,
      input_image_fee_usd: microsToUsdFixed(maxImageFeeMicros),
      estimated_usd: microsToUsdFixed(maxMicros),
      estimated_credits: microsToCredits(maxMicros),
    },
  };
}

export function enforceBudgetFuse({ model, operation, input, maxUsdRaw }) {
  if (maxUsdRaw === null || maxUsdRaw === undefined || maxUsdRaw === "") {
    return { checked: false, estimate: estimateTaskCost(model, operation, input) };
  }
  const budgetMicros = usdToMicros(maxUsdRaw, "--max-usd");
  const estimate = estimateTaskCost(model, operation, input);

  if (!estimate.matched) {
    if (Array.isArray(model?.prices) && model.prices.length > 0) {
      throw new CliError(
        `Budget fuse blocked submit: no published price row matched ${model.slug} (${operation}) with the given parameters, so cost cannot be verified against --max-usd ${microsToDisplay(budgetMicros)}.`,
        EXIT_BUDGET,
        {
          code: "budget_unpriced_configuration",
          details: {
            model: model.slug,
            operation,
            max_usd: microsToUsdFixed(budgetMicros),
          },
        },
      );
    }
    return { checked: true, budgetMicros, estimate };
  }

  if (estimate.maxMicros > budgetMicros) {
    const b = estimate.breakdown;
    const unitDesc =
      b.unit === "second"
        ? `${microsToDisplay(usdToMicros(b.unit_rate_usd))}/sec x ${b.units}s`
        : `${microsToDisplay(usdToMicros(b.unit_rate_usd))}/${b.unit}`;
    const imgFeeDesc =
      BigInt(usdToMicros(b.input_image_fee_usd)) > 0n
        ? ` + ${microsToDisplay(usdToMicros(b.input_image_fee_usd))} input-image fee`
        : "";
    throw new CliError(
      `Budget fuse blocked BEFORE submit (zero spend): estimated ${microsToDisplay(estimate.maxMicros)} (${estimate.maxCredits} credits; ${unitDesc}${imgFeeDesc}) exceeds max budget ${microsToDisplay(budgetMicros)}.`,
      EXIT_BUDGET,
      {
        code: "budget_exceeded",
        details: {
          model: model.slug,
          operation,
          estimated_usd: estimate.maxUsd,
          estimated_credits: estimate.maxCredits,
          max_usd: microsToUsdFixed(budgetMicros),
          breakdown: b,
        },
      },
    );
  }

  return { checked: true, budgetMicros, estimate };
}

// ---------------------------------------------------------------------------
// Local schema validation & typed -i key=val parsing (Runware/WaveSpeed style)
// ---------------------------------------------------------------------------

export function isLocalFileRef(value) {
  return typeof value === "string" && value.startsWith("@") && value.length > 1;
}

export function inferOperation(model, requestedOp, inputObj = {}) {
  const params = model?.parameters && typeof model.parameters === "object" ? model.parameters : {};
  const availableOps = Object.keys(params);
  if (availableOps.length === 0) {
    throw new CliError(`Model "${model?.slug}" publishes no callable operations in /api/catalog.`, EXIT_VALIDATION, {
      code: "no_operations",
    });
  }
  if (requestedOp) {
    if (!Object.prototype.hasOwnProperty.call(params, requestedOp)) {
      throw new CliError(
        `Operation "${requestedOp}" is not supported by "${model.slug}". Available operations: ${availableOps.join(", ")}`,
        EXIT_VALIDATION,
        { code: "invalid_operation", details: { model: model.slug, operation: requestedOp, available_operations: availableOps } },
      );
    }
    return requestedOp;
  }
  if (availableOps.length === 1) return availableOps[0];
  const hasImages =
    inputObj &&
    (inputObj.image_urls !== undefined || inputObj.last_image_urls !== undefined || inputObj.keyframe_urls !== undefined);
  if (hasImages) {
    if (availableOps.includes("image-to-video")) return "image-to-video";
    if (availableOps.includes("image-to-image")) return "image-to-image";
  } else {
    if (availableOps.includes("text-to-video")) return "text-to-video";
    if (availableOps.includes("text-to-image")) return "text-to-image";
  }
  return availableOps[0];
}

function coerceScalar(rawVal, schema) {
  const type = schema?.type;
  if (type === "integer") {
    const trimmed = rawVal.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isSafeInteger(n)) return n;
    }
    return rawVal;
  }
  if (type === "number") {
    const trimmed = rawVal.trim();
    if (trimmed !== "") {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n;
    }
    return rawVal;
  }
  if (type === "boolean") {
    const lower = rawVal.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
    return rawVal;
  }
  if (type === "object") {
    try {
      return JSON.parse(rawVal);
    } catch {
      return rawVal;
    }
  }
  return rawVal;
}

export function applyTypedInputFlags(baseInput, inputEntries, opSchema) {
  const result = { ...(baseInput || {}) };
  const props = opSchema?.properties || {};
  const seenArrayKeys = new Set();

  for (const rawEntry of inputEntries) {
    const eqIdx = rawEntry.indexOf("=");
    if (eqIdx <= 0) {
      throw new CliError(`Invalid -i argument "${rawEntry}": expected key=value format.`, EXIT_VALIDATION, {
        code: "invalid_input_flag",
        details: { raw: rawEntry },
      });
    }
    const key = rawEntry.slice(0, eqIdx).trim();
    const rawVal = rawEntry.slice(eqIdx + 1);
    if (!key || UNSAFE_KEYS.has(key)) {
      throw new CliError(`Invalid input parameter name: "${key}"`, EXIT_VALIDATION, {
        code: "invalid_parameter_name",
        details: { parameter: key },
      });
    }
    const propSchema = Object.prototype.hasOwnProperty.call(props, key) ? props[key] : null;
    if (propSchema?.type === "array") {
      let itemsToAdd;
      const trimmed = rawVal.trim();
      if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            itemsToAdd = parsed;
          } else {
            itemsToAdd = [coerceScalar(rawVal, propSchema.items)];
          }
        } catch {
          itemsToAdd = [coerceScalar(rawVal, propSchema.items)];
        }
      } else {
        itemsToAdd = [coerceScalar(rawVal, propSchema.items)];
      }
      if (!seenArrayKeys.has(key)) {
        result[key] = itemsToAdd;
        seenArrayKeys.add(key);
      } else {
        result[key] = [...(Array.isArray(result[key]) ? result[key] : []), ...itemsToAdd];
      }
    } else {
      result[key] = propSchema ? coerceScalar(rawVal, propSchema) : rawVal;
    }
  }

  return result;
}

function validateLocalFileExists(refStr, paramPath, cwd, errors) {
  const rawFilePath = refStr.slice(1);
  if (!rawFilePath || rawFilePath.includes("\0")) {
    errors.push({
      parameter: paramPath,
      code: "invalid_local_file",
      message: `Invalid local file reference "${refStr}".`,
    });
    return;
  }
  const absPath = path.resolve(cwd, rawFilePath);
  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch {
    errors.push({
      parameter: paramPath,
      code: "file_not_found",
      message: `Local file not found for ${paramPath}: ${absPath}`,
    });
    return;
  }
  if (!stat.isFile()) {
    errors.push({
      parameter: paramPath,
      code: "not_a_file",
      message: `Path for ${paramPath} is not a regular file: ${absPath}`,
    });
    return;
  }
  if (stat.size <= 0) {
    errors.push({
      parameter: paramPath,
      code: "empty_file",
      message: `Local file for ${paramPath} is empty (0 bytes): ${absPath}`,
    });
    return;
  }
  if (stat.size > MAX_UPLOAD_BYTES) {
    errors.push({
      parameter: paramPath,
      code: "file_too_large",
      message: `Local file for ${paramPath} (${stat.size} bytes) exceeds maximum upload size of ${MAX_UPLOAD_BYTES} bytes.`,
    });
  }
}

function isValidHttpsUri(val) {
  return typeof val === "string" && /^https:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(val);
}

function validateValue(schema, value, paramPath, { allowLocalFileRefs, cwd, fieldName }, errors) {
  if (!schema || typeof schema !== "object") return;
  const type = schema.type;

  if (type === "string") {
    if (typeof value !== "string") {
      errors.push({
        parameter: paramPath,
        code: "invalid_type",
        message: `${paramPath} must be a string (got ${typeof value}).`,
      });
      return;
    }
    if (allowLocalFileRefs && isLocalFileRef(value) && (schema.format === "uri" || /_url$/i.test(fieldName || ""))) {
      validateLocalFileExists(value, paramPath, cwd, errors);
      return;
    }
    const charLen = Array.from(value).length;
    if (schema.minLength !== undefined && charLen < schema.minLength) {
      errors.push({
        parameter: paramPath,
        code: "min_length",
        message: `${paramPath} must be at least ${schema.minLength} characters (got ${charLen}).`,
      });
    }
    if (schema.maxLength !== undefined && charLen > schema.maxLength) {
      errors.push({
        parameter: paramPath,
        code: "max_length",
        message: `${paramPath} must be at most ${schema.maxLength} characters (got ${charLen}).`,
      });
    }
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(value)) {
          errors.push({
            parameter: paramPath,
            code: "pattern_mismatch",
            message: `${paramPath} does not match required pattern ${schema.pattern}.`,
          });
        }
      } catch {}
    }
    if (schema.format === "uri" && !isValidHttpsUri(value)) {
      errors.push({
        parameter: paramPath,
        code: "invalid_uri",
        message: `${paramPath} must be a valid https:// URL (or @./local-file to upload).`,
      });
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
      errors.push({
        parameter: paramPath,
        code: "invalid_enum",
        message: `${paramPath} must be one of [${schema.enum.join(", ")}] (got "${value}").`,
      });
    }
    return;
  }

  if (type === "integer" || type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || (type === "integer" && !Number.isInteger(value))) {
      errors.push({
        parameter: paramPath,
        code: "invalid_type",
        message: `${paramPath} must be a${type === "integer" ? "n integer" : " number"} (got ${JSON.stringify(value)}).`,
      });
      return;
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({
        parameter: paramPath,
        code: "below_minimum",
        message: `${paramPath} must be >= ${schema.minimum} (got ${value}).`,
      });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({
        parameter: paramPath,
        code: "above_maximum",
        message: `${paramPath} must be <= ${schema.maximum} (got ${value}).`,
      });
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
      errors.push({
        parameter: paramPath,
        code: "invalid_enum",
        message: `${paramPath} must be one of [${schema.enum.join(", ")}] (got ${value}).`,
      });
    }
    return;
  }

  if (type === "boolean") {
    if (typeof value !== "boolean") {
      errors.push({
        parameter: paramPath,
        code: "invalid_type",
        message: `${paramPath} must be a boolean true/false (got ${JSON.stringify(value)}).`,
      });
      return;
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
      errors.push({
        parameter: paramPath,
        code: "invalid_enum",
        message: `${paramPath} must be one of [${schema.enum.join(", ")}] (got ${value}).`,
      });
    }
    return;
  }

  if (type === "array") {
    if (!Array.isArray(value)) {
      errors.push({
        parameter: paramPath,
        code: "invalid_type",
        message: `${paramPath} must be an array (got ${typeof value}).`,
      });
      return;
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push({
        parameter: paramPath,
        code: "min_items",
        message: `${paramPath} requires at least ${schema.minItems} item(s) (got ${value.length}).`,
      });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push({
        parameter: paramPath,
        code: "max_items",
        message: `${paramPath} allows at most ${schema.maxItems} item(s) (got ${value.length}).`,
      });
    }
    const isUrlListField = /_urls$/i.test(fieldName || "");
    const itemSchema =
      schema.items && typeof schema.items === "object"
        ? schema.items
        : isUrlListField
          ? { type: "string", format: "uri" }
          : null;

    for (let idx = 0; idx < value.length; idx++) {
      const item = value[idx];
      const itemPath = `${paramPath}[${idx}]`;
      if (allowLocalFileRefs && isLocalFileRef(item) && (itemSchema?.format === "uri" || isUrlListField)) {
        validateLocalFileExists(item, itemPath, cwd, errors);
        continue;
      }
      if (itemSchema) {
        validateValue(itemSchema, item, itemPath, { allowLocalFileRefs, cwd, fieldName: "" }, errors);
      }
    }
    return;
  }

  if (type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      errors.push({
        parameter: paramPath,
        code: "invalid_type",
        message: `${paramPath} must be a JSON object.`,
      });
    }
  }
}

export function validateInputAgainstSchema(schema, input, { allowLocalFileRefs = true, cwd = process.cwd() } = {}) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    errors.push({
      parameter: "input",
      code: "invalid_type",
      message: "input must be a JSON object.",
    });
    return { valid: false, errors };
  }

  const props = schema?.properties && typeof schema.properties === "object" ? schema.properties : {};
  const allowedKeys = Object.keys(props);
  // GikyAPI contracts are closed by default (additionalProperties: false).
  const disallowAdditional = schema?.additionalProperties !== true;

  if (disallowAdditional) {
    for (const key of Object.keys(input)) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) {
        errors.push({
          parameter: `input.${key}`,
          code: "additional_property",
          message: `Unknown parameter "input.${key}" (additionalProperties: false). Allowed parameters: ${allowedKeys.join(", ") || "(none)"}.`,
        });
      }
    }
  }

  for (const reqKey of schema?.required || []) {
    if (!Object.prototype.hasOwnProperty.call(input, reqKey) || input[reqKey] === undefined) {
      const prop = props[reqKey];
      const hint = Array.isArray(prop?.enum) ? ` (allowed: ${prop.enum.join(", ")})` : "";
      errors.push({
        parameter: `input.${reqKey}`,
        code: "missing_required",
        message: `Missing required parameter "input.${reqKey}"${hint}.`,
      });
    }
  }

  for (const [key, val] of Object.entries(input)) {
    if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
    if (val === undefined) continue;
    validateValue(props[key], val, `input.${key}`, { allowLocalFileRefs, cwd, fieldName: key }, errors);
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Sandboxed --out validation & GET-only exclusive wx download (Kie-style safety)
// ---------------------------------------------------------------------------

export function resolveSandboxedOutputPath(rawOutPath, sandboxRootInput = null, env = process.env) {
  if (typeof rawOutPath !== "string" || !rawOutPath.trim() || rawOutPath.includes("\0")) {
    throw new CliError("Invalid --out path: must be a non-empty path without NUL bytes.", EXIT_VALIDATION, {
      code: "invalid_out_path",
    });
  }

  const rootCandidate = path.resolve(
    sandboxRootInput || (typeof env.GIKY_OUTPUT_DIR === "string" && env.GIKY_OUTPUT_DIR.trim()) || process.cwd(),
  );

  let sandboxRoot;
  try {
    sandboxRoot = fs.realpathSync(rootCandidate);
  } catch {
    throw new CliError(`Output sandbox directory does not exist: ${rootCandidate}`, EXIT_VALIDATION, {
      code: "invalid_output_dir",
    });
  }

  const candidate = path.resolve(sandboxRoot, rawOutPath.trim());

  // Walk up from candidate's parent until we find an existing directory to resolve symlinks cleanly.
  const trailingSegments = [path.basename(candidate)];
  let cursor = path.dirname(candidate);
  while (true) {
    try {
      const realAncestor = fs.realpathSync(cursor);
      const realTarget = path.join(realAncestor, ...trailingSegments.reverse());
      const rel = path.relative(sandboxRoot, realTarget);
      if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new CliError(
          `Unsafe --out path "${rawOutPath}": resolves outside allowed output directory "${sandboxRoot}".`,
          EXIT_VALIDATION,
          {
            code: "out_path_traversal",
            details: { out_path: rawOutPath, sandbox_root: sandboxRoot },
          },
        );
      }

      // Check existing target (including symlinks and directories) BEFORE submitting any paid task!
      let exists = false;
      try {
        fs.lstatSync(realTarget);
        exists = true;
      } catch (err) {
        if (err && err.code !== "ENOENT") {
          throw new CliError(`Cannot inspect --out path "${realTarget}": ${err.message}`, EXIT_VALIDATION, {
            code: "out_path_unreadable",
          });
        }
      }
      if (exists) {
        throw new CliError(
          `Refusing to overwrite existing file or path: "${realTarget}" (exclusive write mode).`,
          EXIT_VALIDATION,
          {
            code: "out_path_exists",
            details: { target_path: realTarget },
          },
        );
      }

      return { sandboxRoot, targetPath: realTarget };
    } catch (err) {
      if (err instanceof CliError) throw err;
      if (err && err.code === "ENOENT") {
        const parent = path.dirname(cursor);
        if (parent === cursor) {
          throw new CliError(`Cannot resolve output path ancestor for "${rawOutPath}".`, EXIT_VALIDATION, {
            code: "invalid_out_path",
          });
        }
        trailingSegments.push(path.basename(cursor));
        cursor = parent;
        continue;
      }
      throw new CliError(`Failed to validate --out path "${rawOutPath}": ${err.message}`, EXIT_VALIDATION, {
        code: "invalid_out_path",
      });
    }
  }
}

export function deriveIndexedOutputPath(basePath, index) {
  if (index === 0) return basePath;
  const parsed = path.parse(basePath);
  return path.join(parsed.dir, `${parsed.name}-${index + 1}${parsed.ext}`);
}

export async function downloadFileGetWx(url, rawOutPath, { sandboxDir = null, env = process.env, timeoutMs = 120_000 } = {}) {
  // Re-verify sandbox containment & non-existence right before creating directories/file (TOCTOU guard).
  const { sandboxRoot, targetPath } = resolveSandboxedOutputPath(rawOutPath, sandboxDir, env);
  const parentDir = path.dirname(targetPath);
  fs.mkdirSync(parentDir, { recursive: true });
  const realParent = fs.realpathSync(parentDir);
  const parentRel = path.relative(sandboxRoot, realParent);
  if (parentRel.startsWith("..") || path.isAbsolute(parentRel)) {
    throw new CliError(
      `Unsafe output parent directory "${realParent}" escapes sandbox "${sandboxRoot}".`,
      EXIT_VALIDATION,
      { code: "out_path_traversal" },
    );
  }
  const safeFinalPath = path.join(realParent, path.basename(targetPath));

  // IMPORTANT: Always use GET (never HEAD) — Volcengine TOS & some signed CDN URLs return 403 on HEAD.
  let res;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new CliError(`Failed to download output from ${url}: ${err.message}`, EXIT_ERROR, {
      code: "download_network_error",
    });
  }

  if (!res.ok) {
    throw new CliError(`Failed to download output (HTTP ${res.status}) from ${url}`, EXIT_ERROR, {
      code: "download_http_error",
      details: { status: res.status, url },
    });
  }

  const contentType = res.headers.get("content-type") || "application/octet-stream";
  const bytes = Buffer.from(await res.arrayBuffer());

  // Exclusive create ('wx') refuses overwrite atomically at the OS kernel level.
  let fh;
  try {
    fh = await fsp.open(safeFinalPath, "wx");
  } catch (err) {
    if (err && err.code === "EEXIST") {
      throw new CliError(`Refusing to overwrite existing file: "${safeFinalPath}"`, EXIT_VALIDATION, {
        code: "out_path_exists",
        details: { target_path: safeFinalPath },
      });
    }
    throw new CliError(`Cannot create output file "${safeFinalPath}": ${err.message}`, EXIT_ERROR, {
      code: "write_error",
    });
  }

  try {
    await fh.writeFile(bytes);
  } catch (err) {
    try {
      await fh.close();
    } catch {}
    try {
      await fsp.unlink(safeFinalPath);
    } catch {}
    throw new CliError(`Failed while writing output file "${safeFinalPath}": ${err.message}`, EXIT_ERROR, {
      code: "write_error",
    });
  }
  await fh.close();

  return {
    url,
    path: safeFinalPath,
    bytes: bytes.length,
    content_type: contentType,
  };
}

// ---------------------------------------------------------------------------
// HTTP client with User-Agent, Retry-After handling, and safe error parsing
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRetryAfterMs(headerValue, defaultMs = 1000) {
  if (!headerValue) return defaultMs;
  const trimmed = String(headerValue).trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    return Math.min(120_000, Math.max(0, Math.round(sec * 1000)));
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.min(120_000, Math.max(0, parsedDate - Date.now()));
  }
  return defaultMs;
}

export async function apiRequest({
  baseUrl,
  method = "GET",
  endpoint,
  apiKey = null,
  headers = {},
  body = undefined,
  timeoutMs = 30_000,
  maxRetries = 3,
  onStatus = null,
}) {
  const url = `${baseUrl}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
  const reqHeaders = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
    ...headers,
  };
  if (apiKey) {
    reqHeaders.Authorization = `Bearer ${apiKey}`;
  }

  let bodyPayload = body;
  if (body !== undefined && !(body instanceof FormData) && typeof body !== "string" && !Buffer.isBuffer(body)) {
    reqHeaders["Content-Type"] = "application/json";
    bodyPayload = JSON.stringify(body);
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: reqHeaders,
        body: bodyPayload,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const msg = sanitizeSecret(err?.message || String(err), apiKey);
      throw new CliError(`Network error calling ${method} ${endpoint}: ${msg}`, EXIT_ERROR, {
        code: "network_error",
        details: { method, endpoint },
      });
    }

    const rawText = await res.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }

    if (res.status === 429 && attempt < maxRetries) {
      const waitMs = parseRetryAfterMs(res.headers.get("retry-after"), 1000);
      if (typeof onStatus === "function") {
        onStatus(`Rate limited (429) on ${method} ${endpoint}; honoring Retry-After (${(waitMs / 1000).toFixed(2)}s)...`);
      }
      await sleep(waitMs);
      continue;
    }

    return {
      ok: res.ok,
      status: res.status,
      headers: res.headers,
      data,
      text: rawText,
    };
  }

  throw new CliError(`Exhausted retries on ${method} ${endpoint}`, EXIT_ERROR, { code: "retry_exhausted" });
}

function buildApiCliError(res, context, apiKey = null) {
  const errObj = res.data?.error && typeof res.data.error === "object" ? res.data.error : null;
  const code = errObj?.code || `http_${res.status}`;
  const rawMsg =
    errObj?.message ||
    (typeof res.data?.message === "string" ? res.data.message : "") ||
    (res.text ? res.text.slice(0, 240) : `HTTP ${res.status}`);
  const safeMsg = sanitizeSecret(rawMsg, apiKey);
  const paramPart = errObj?.parameter ? ` [parameter: ${errObj.parameter}]` : "";
  const reqIdPart = errObj?.request_id ? ` (request_id: ${errObj.request_id})` : "";
  return new CliError(`${context} failed (HTTP ${res.status}, ${code})${paramPart}: ${safeMsg}${reqIdPart}`, EXIT_ERROR, {
    code,
    details: {
      http_status: res.status,
      ...(errObj?.parameter ? { parameter: errObj.parameter } : {}),
      ...(errObj?.retryable !== undefined ? { retryable: errObj.retryable } : {}),
      ...(errObj?.request_id ? { request_id: errObj.request_id } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// Catalog, upload, submit & polling primitives
// ---------------------------------------------------------------------------

export async function fetchCatalog(baseUrl) {
  // Public endpoint — NEVER send Authorization header!
  const res = await apiRequest({ baseUrl, method: "GET", endpoint: "/api/catalog", apiKey: null });
  if (!res.ok || !res.data || !Array.isArray(res.data.models)) {
    throw buildApiCliError(res, "GET /api/catalog");
  }
  return res.data;
}

export function findModelInCatalog(catalog, slug) {
  const exact = catalog.models.find((m) => m.slug === slug);
  if (exact) return exact;
  const lower = slug.toLowerCase();
  const suggestions = catalog.models
    .filter((m) => m.slug.toLowerCase().includes(lower) || (m.name || "").toLowerCase().includes(lower))
    .slice(0, 5)
    .map((m) => m.slug);
  const hint = suggestions.length > 0 ? ` Did you mean: ${suggestions.join(", ")}?` : "";
  throw new CliError(`Model "${slug}" not found in /api/catalog.${hint}`, EXIT_VALIDATION, {
    code: "model_not_found",
    details: { model: slug, suggestions },
  });
}

export function inferMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

export async function uploadLocalFile({ baseUrl, apiKey, filePath, cwd = process.cwd(), onStatus = null }) {
  const absPath = path.resolve(cwd, filePath);
  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch {
    throw new CliError(`Local file not found: ${absPath}`, EXIT_VALIDATION, { code: "file_not_found" });
  }
  if (!stat.isFile()) {
    throw new CliError(`Path is not a regular file: ${absPath}`, EXIT_VALIDATION, { code: "not_a_file" });
  }
  if (stat.size <= 0) {
    throw new CliError(`Local file is empty: ${absPath}`, EXIT_VALIDATION, { code: "empty_file" });
  }
  if (stat.size > MAX_UPLOAD_BYTES) {
    throw new CliError(
      `Local file "${absPath}" (${stat.size} bytes) exceeds 15 MiB upload limit.`,
      EXIT_VALIDATION,
      { code: "file_too_large" },
    );
  }

  const bytes = await fsp.readFile(absPath);
  const contentType = inferMimeType(absPath);
  const filename = path.basename(absPath);

  if (typeof onStatus === "function") {
    onStatus(`Uploading local file ${filename} (${bytes.length} bytes, ${contentType}) to POST /v1/uploads...`);
  }

  const form = new FormData();
  form.append("file", new Blob([bytes], { type: contentType }), filename);

  const res = await apiRequest({
    baseUrl,
    method: "POST",
    endpoint: "/v1/uploads",
    apiKey,
    body: form,
    timeoutMs: 60_000,
    onStatus,
  });

  if (res.status === 404 || res.status === 503) {
    const serverCode = res.data?.error?.code || (res.status === 404 ? "uploads_not_available" : "upload_storage_unconfigured");
    throw new CliError(
      `Local file upload via POST /v1/uploads is not enabled on ${baseUrl} (HTTP ${res.status}: ${serverCode}). ` +
        `Host "${filename}" at a public https:// URL (e.g. Cloudflare R2 or S3) and pass that URL directly (e.g. -i image_urls=https://...).`,
      EXIT_ERROR,
      {
        code: serverCode,
        details: {
          http_status: res.status,
          file: absPath,
          hint: "Pass a public https:// URL instead of @local-file until upload storage is enabled on the server.",
        },
      },
    );
  }

  if (!res.ok) {
    throw buildApiCliError(res, "POST /v1/uploads", apiKey);
  }

  const uploadedUrl = res.data?.url || res.data?.data?.url;
  if (typeof uploadedUrl !== "string" || !/^https?:\/\//i.test(uploadedUrl)) {
    throw new CliError("POST /v1/uploads succeeded but did not return a valid url.", EXIT_ERROR, {
      code: "invalid_upload_response",
    });
  }

  return {
    url: uploadedUrl,
    expires_at: res.data?.expires_at || res.data?.data?.expires_at || null,
    content_type: res.data?.content_type || contentType,
    size_bytes: res.data?.size_bytes ?? bytes.length,
    source_path: absPath,
  };
}

async function resolveInputUploads(input, { baseUrl, apiKey, cwd = process.cwd(), onStatus = null }) {
  const resolved = structuredClone(input);
  const uploads = [];

  for (const [key, val] of Object.entries(resolved)) {
    if (isLocalFileRef(val)) {
      const up = await uploadLocalFile({ baseUrl, apiKey, filePath: val.slice(1), cwd, onStatus });
      resolved[key] = up.url;
      uploads.push({ parameter: `input.${key}`, ...up });
    } else if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        if (isLocalFileRef(val[i])) {
          const up = await uploadLocalFile({ baseUrl, apiKey, filePath: val[i].slice(1), cwd, onStatus });
          val[i] = up.url;
          uploads.push({ parameter: `input.${key}[${i}]`, ...up });
        }
      }
    }
  }

  return { input: resolved, uploads };
}

export async function pollTask({
  baseUrl,
  apiKey,
  taskId,
  timeoutMs = 600_000,
  pollIntervalMs = 2_000,
  onStatus = null,
}) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastTask = null;
  let warnedNeedsReview = false;
  let pollCount = 0;

  while (true) {
    const res = await apiRequest({
      baseUrl,
      method: "GET",
      endpoint: `/v1/tasks/${encodeURIComponent(taskId)}`,
      apiKey,
      onStatus,
    });
    if (!res.ok || !res.data) {
      throw buildApiCliError(res, `GET /v1/tasks/${taskId}`, apiKey);
    }
    const task = res.data;
    lastTask = task;
    pollCount++;
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

    if (task.status === "succeeded" || task.status === "failed") {
      return { task, timedOut: false, polls: pollCount };
    }

    if (task.status === "needs_review" && !warnedNeedsReview) {
      warnedNeedsReview = true;
      if (typeof onStatus === "function") {
        onStatus(
          `[${elapsedSec}s] Task ${taskId} is in needs_review (under reconciliation — NEVER treat as terminal failure or resubmit). Continuing to poll...`,
        );
      }
    } else if (typeof onStatus === "function") {
      onStatus(`[${elapsedSec}s] Task ${taskId}: ${task.status}...`);
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { task: lastTask, timedOut: true, polls: pollCount };
    }

    const nextWait = Math.min(remainingMs, pollIntervalMs);
    await sleep(nextWait);
  }
}

// ---------------------------------------------------------------------------
// Formatting helpers (tables, live schema introspection)
// ---------------------------------------------------------------------------

function formatTable(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length)),
  );
  const pad = (s, w) => String(s ?? "").padEnd(w, " ");
  const line = (cols) => cols.map((c, i) => pad(c, widths[i])).join("  ").trimEnd();
  return [line(headers), line(widths.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n");
}

function summarizeModelRow(model) {
  const ops = Object.keys(model.parameters || {});
  const resSet = new Set();
  for (const opSchema of Object.values(model.parameters || {})) {
    const resEnum = opSchema?.properties?.resolution?.enum;
    if (Array.isArray(resEnum)) {
      for (const r of resEnum) resSet.add(String(r));
    }
  }
  const prices = Array.isArray(model.prices) ? model.prices : [];
  for (const p of prices) {
    if (p.resolution && p.resolution !== "default") resSet.add(String(p.resolution));
  }

  let minMicros = null;
  let maxMicros = null;
  const units = new Set();
  for (const p of prices) {
    try {
      const m = usdToMicros(p.amount);
      if (minMicros === null || m < minMicros) minMicros = m;
      if (maxMicros === null || m > maxMicros) maxMicros = m;
      if (p.unit) units.add(p.unit);
    } catch {}
  }

  const unitLabel =
    units.size === 1
      ? [...units][0] === "second"
        ? "/sec"
        : [...units][0] === "image"
          ? "/img"
          : `/${[...units][0]}`
      : units.size > 1
        ? `/${[...units].join("|")}`
        : "";

  const priceRange =
    minMicros === null
      ? "n/a"
      : minMicros === maxMicros
        ? `${microsToDisplay(minMicros)}${unitLabel}`
        : `${microsToDisplay(minMicros)}-${microsToDisplay(maxMicros)}${unitLabel}`;

  return {
    slug: model.slug,
    name: model.name || model.slug,
    kind: model.kind || "unknown",
    available: model.generationAvailable === true,
    operations: ops,
    resolutions: [...resSet],
    price_min_usd: minMicros !== null ? microsToUsdFixed(minMicros) : null,
    price_max_usd: maxMicros !== null ? microsToUsdFixed(maxMicros) : null,
    unit: units.size === 1 ? [...units][0] : [...units].join(",") || null,
    price_range: priceRange,
  };
}

function describeConstraints(prop) {
  if (!prop || typeof prop !== "object") return "";
  const parts = [];
  if (Array.isArray(prop.enum) && prop.enum.length > 0) {
    const isContiguousInts =
      prop.enum.length > 6 &&
      prop.enum.every((v, idx) => Number.isInteger(v) && (idx === 0 || v === prop.enum[idx - 1] + 1));
    if (isContiguousInts) {
      parts.push(`enum: ${prop.enum[0]}..${prop.enum[prop.enum.length - 1]} (${prop.enum.length} integers)`);
    } else if (prop.enum.length > 10) {
      parts.push(`enum: ${prop.enum.slice(0, 6).join("|")}|...|${prop.enum.slice(-2).join("|")} (${prop.enum.length})`);
    } else {
      parts.push(`enum: ${prop.enum.join("|")}`);
    }
  }
  if (prop.minimum !== undefined && prop.maximum !== undefined) {
    parts.push(`range: ${prop.minimum}..${prop.maximum}`);
  } else if (prop.minimum !== undefined) {
    parts.push(`min: ${prop.minimum}`);
  } else if (prop.maximum !== undefined) {
    parts.push(`max: ${prop.maximum}`);
  }
  if (prop.minLength !== undefined && prop.maxLength !== undefined) {
    parts.push(`len: ${prop.minLength}..${prop.maxLength}`);
  } else if (prop.maxLength !== undefined) {
    parts.push(`maxLen: ${prop.maxLength}`);
  } else if (prop.minLength !== undefined) {
    parts.push(`minLen: ${prop.minLength}`);
  }
  if (prop.minItems !== undefined && prop.maxItems !== undefined) {
    parts.push(`items: ${prop.minItems}..${prop.maxItems}`);
  } else if (prop.maxItems !== undefined) {
    parts.push(`maxItems: ${prop.maxItems}`);
  } else if (prop.minItems !== undefined) {
    parts.push(`minItems: ${prop.minItems}`);
  }
  if (prop.items?.type) {
    parts.push(`itemType: ${prop.items.type}${prop.items.format ? `(${prop.items.format})` : ""}`);
  }
  if (prop.format) parts.push(`format: ${prop.format}`);
  if (prop.pattern) parts.push(`pattern: ${prop.pattern}`);
  return parts.join("; ");
}

function buildExampleCommand(model, op, opSchema) {
  const props = opSchema?.properties || {};
  const required = new Set(opSchema?.required || []);
  const flags = [`giky run ${model.slug}`, `--operation ${op}`];

  for (const [k, prop] of Object.entries(props)) {
    if (!required.has(k)) continue;
    if (k === "prompt") {
      flags.push(`-i prompt="A cinematic shot of waves at golden hour"`);
    } else if (k === "image_urls") {
      flags.push(`-i image_urls=@./input.png`);
    } else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      flags.push(`-i ${k}=${prop.enum[0]}`);
    } else if (prop.type === "integer" || prop.type === "number") {
      flags.push(`-i ${k}=${prop.minimum ?? 5}`);
    } else if (prop.type === "boolean") {
      flags.push(`-i ${k}=true`);
    } else if (prop.type === "array") {
      flags.push(`-i ${k}=https://example.com/asset.png`);
    } else {
      flags.push(`-i ${k}=value`);
    }
  }
  const ext = model.kind === "video" ? "mp4" : "png";
  flags.push(`--wait --out ./output.${ext}`);
  return flags.join(" ");
}

function formatSchemaHuman(model, filterOp = null) {
  const lines = [];
  lines.push(`${model.name || model.slug} (${model.slug})`);
  lines.push(
    `Kind: ${model.kind} | Available: ${model.generationAvailable ? "yes" : "no"}` +
      (model.company?.name ? ` | Provider: ${model.company.name}` : ""),
  );
  if (model.summary) lines.push(`Summary: ${model.summary}`);

  const params = model.parameters || {};
  const ops = filterOp ? [filterOp] : Object.keys(params);

  for (const op of ops) {
    const opSchema = params[op];
    if (!opSchema) continue;
    lines.push("");
    lines.push(`Operation: ${op}`);
    const reqSet = new Set(opSchema.required || []);
    const props = opSchema.properties || {};
    const rows = Object.entries(props).map(([field, prop]) => [
      field,
      prop.type || "any",
      reqSet.has(field) ? "yes" : "no",
      describeConstraints(prop),
    ]);
    lines.push(formatTable(["FIELD", "TYPE", "REQUIRED", "CONSTRAINTS"], rows));

    // Pricing summary for this operation
    const opPrices = (model.prices || []).filter((p) => !p.operation || p.operation === op);
    if (opPrices.length > 0) {
      const grouped = new Map();
      for (const p of opPrices) {
        const whenStr =
          p.when && Object.keys(p.when).length > 0
            ? " " +
              Object.entries(p.when)
                .map(([k, v]) => `${k}=${v}`)
                .join(",")
            : "";
        const feeStr = p.inputImageFee
          ? ` (+${microsToDisplay(usdToMicros(p.inputImageFee.amount))}/img >${p.inputImageFee.free} free)`
          : "";
        const key = `${p.resolution || "default"}${whenStr}|${p.amount}|${p.unit}|${feeStr}`;
        if (!grouped.has(key)) {
          grouped.set(key, `${p.resolution || "default"}${whenStr}: ${microsToDisplay(usdToMicros(p.amount))}/${p.unit}${feeStr}`);
        }
      }
      lines.push(`Prices (${op}): ${[...grouped.values()].slice(0, 8).join(" | ")}${grouped.size > 8 ? ` (+${grouped.size - 8} more)` : ""}`);
    }

    lines.push("Example:");
    lines.push(`  ${buildExampleCommand(model, op, opSchema)}`);
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// MCP client config generator & safe writer (`giky setup mcp`)
// ---------------------------------------------------------------------------

const VALID_MCP_CLIENTS = ["claude", "codex", "cursor", "antigravity"];

export function buildMcpConfigs({
  client = "all",
  mode = "hosted",
  baseUrl = DEFAULT_BASE_URL,
  cwd = process.cwd(),
  env = process.env,
  cliScriptPath = fileURLToPath(import.meta.url),
}) {
  const normalizedClient = client === "claude-code" ? "claude" : client;
  if (normalizedClient !== "all" && !VALID_MCP_CLIENTS.includes(normalizedClient)) {
    throw new CliError(
      `Invalid --client "${client}". Expected one of: claude, codex, cursor, antigravity, all.`,
      EXIT_VALIDATION,
      { code: "invalid_client" },
    );
  }
  if (mode !== "hosted" && mode !== "local") {
    throw new CliError(`Invalid --mode "${mode}". Expected "hosted" or "local".`, EXIT_VALIDATION, {
      code: "invalid_mode",
    });
  }

  const home = getHomeDir(env);
  const targets = normalizedClient === "all" ? VALID_MCP_CLIENTS : [normalizedClient];
  const hostedUrl = `${baseUrl}/mcp`;
  const localArgs = [path.resolve(cliScriptPath), "mcp"];
  const localEnv = baseUrl !== DEFAULT_BASE_URL ? { GIKY_BASE_URL: baseUrl } : undefined;

  const configs = [];
  for (const name of targets) {
    if (name === "claude") {
      const filePath = path.join(cwd, ".mcp.json");
      const entryKey = mode === "hosted" ? "gikyApi" : "giky";
      const entry =
        mode === "hosted"
          ? { type: "http", url: hostedUrl }
          : { command: "node", args: localArgs, ...(localEnv ? { env: localEnv } : {}) };
      configs.push({
        client: "claude",
        mode,
        format: "json",
        file: filePath,
        rootKey: "mcpServers",
        entryKey,
        entry,
        snippet: JSON.stringify({ mcpServers: { [entryKey]: entry } }, null, 2),
        cli_hint:
          mode === "hosted"
            ? `claude mcp add --transport http giky-api ${hostedUrl}\nclaude mcp login giky-api`
            : `claude mcp add giky -- node ${path.resolve(cliScriptPath)} mcp`,
      });
    } else if (name === "codex") {
      const filePath = path.join(home, ".codex", "config.toml");
      const tableName = mode === "hosted" ? "mcp_servers.giky_api" : "mcp_servers.giky";
      let tomlBlock;
      if (mode === "hosted") {
        tomlBlock = `[${tableName}]\nurl = ${JSON.stringify(hostedUrl)}\n`;
      } else {
        tomlBlock =
          `[${tableName}]\ncommand = "node"\nargs = [${localArgs.map((a) => JSON.stringify(a)).join(", ")}]\n` +
          (localEnv ? `[${tableName}.env]\nGIKY_BASE_URL = ${JSON.stringify(baseUrl)}\n` : "");
      }
      configs.push({
        client: "codex",
        mode,
        format: "toml",
        file: filePath,
        tableName,
        snippet: tomlBlock.trimEnd(),
        cli_hint:
          mode === "hosted"
            ? `codex mcp add giky-api --url ${hostedUrl}\ncodex mcp login giky-api`
            : `codex mcp add giky -- node ${path.resolve(cliScriptPath)} mcp`,
      });
    } else if (name === "cursor") {
      const filePath = path.join(cwd, ".cursor", "mcp.json");
      const entryKey = mode === "hosted" ? "giky-api" : "giky";
      const entry =
        mode === "hosted"
          ? { url: hostedUrl }
          : { command: "node", args: localArgs, ...(localEnv ? { env: localEnv } : {}) };
      configs.push({
        client: "cursor",
        mode,
        format: "json",
        file: filePath,
        rootKey: "mcpServers",
        entryKey,
        entry,
        snippet: JSON.stringify({ mcpServers: { [entryKey]: entry } }, null, 2),
      });
    } else if (name === "antigravity") {
      const filePath = path.join(home, ".gemini", "antigravity", "mcp_config.json");
      const entryKey = mode === "hosted" ? "giky-api" : "giky";
      const entry =
        mode === "hosted"
          ? { serverUrl: hostedUrl }
          : { command: "node", args: localArgs, ...(localEnv ? { env: localEnv } : {}) };
      configs.push({
        client: "antigravity",
        mode,
        format: "json",
        file: filePath,
        rootKey: "mcpServers",
        entryKey,
        entry,
        snippet: JSON.stringify({ mcpServers: { [entryKey]: entry } }, null, 2),
      });
    }
  }
  return configs;
}

function writeMcpConfigEntry(cfg) {
  fs.mkdirSync(path.dirname(cfg.file), { recursive: true });
  if (cfg.format === "json") {
    let doc = {};
    if (fs.existsSync(cfg.file)) {
      const raw = fs.readFileSync(cfg.file, "utf8").trim();
      if (raw) {
        try {
          doc = JSON.parse(raw);
        } catch (err) {
          throw new CliError(`Existing JSON file "${cfg.file}" is invalid JSON: ${err.message}`, EXIT_ERROR, {
            code: "invalid_existing_config",
          });
        }
      }
    }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) doc = {};
    if (!doc[cfg.rootKey] || typeof doc[cfg.rootKey] !== "object" || Array.isArray(doc[cfg.rootKey])) {
      doc[cfg.rootKey] = {};
    }
    doc[cfg.rootKey][cfg.entryKey] = cfg.entry;
    fs.writeFileSync(cfg.file, JSON.stringify(doc, null, 2) + "\n", "utf8");
    return;
  }

  // Safe TOML section upsert (preserves unrelated tables in ~/.codex/config.toml).
  const existing = fs.existsSync(cfg.file) ? fs.readFileSync(cfg.file, "utf8") : "";
  const escaped = cfg.tableName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionRe = new RegExp(
    `^\\[${escaped}(?:\\.env)?\\][\\s\\S]*?(?=^\\[(?!${escaped}\\.env\\])|$)`,
    "gm",
  );
  const cleaned = existing.replace(sectionRe, "").trimEnd();
  const next = (cleaned ? cleaned + "\n\n" : "") + cfg.snippet + "\n";
  fs.writeFileSync(cfg.file, next, "utf8");
}

// ---------------------------------------------------------------------------
// Local non-blocking Stdio MCP server (`giky mcp`)
// ---------------------------------------------------------------------------

export const MCP_TOOLS = [
  {
    name: "giky_list_models",
    description:
      "Discover GikyAPI image and video models from the live public /api/catalog (no API key required). Filter by query, kind (image/video), or availability.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional search term matching model slug, name, family, or summary." },
        kind: { type: "string", enum: ["image", "video"], description: "Optional media kind filter." },
        available_only: { type: "boolean", description: "When true, only return models currently available for generation." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "giky_model_schema",
    description:
      "Inspect exact operation schemas, required/optional inputs, enums, limits, and published USD prices for one GikyAPI model from live /api/catalog.",
    inputSchema: {
      type: "object",
      required: ["model"],
      properties: {
        model: { type: "string", description: "Exact catalog model slug (e.g. seedance-2-0-fast, seedream-5-flash)." },
        operation: { type: "string", description: "Optional operation name to filter (e.g. text-to-video, image-to-video)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "giky_balance",
    description: "Check current prepaid balance in USD and credits ($1 = 100 credits) for the configured GikyAPI key.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "giky_submit_task",
    description:
      "Validate inputs locally, enforce budget ceiling (max_usd / GIKY_MAX_USD), submit a generation task to POST /v1/tasks with a stable Idempotency-Key, and wait inline up to 20s before handing back { task_id, status: 'running', hint } to prevent MCP timeouts and double-billing.",
    inputSchema: {
      type: "object",
      required: ["model", "input"],
      properties: {
        model: { type: "string", description: "Exact catalog model slug." },
        operation: { type: "string", description: "Operation key (auto-inferred if omitted)." },
        input: { type: "object", description: "Model input parameters matching giky_model_schema." },
        max_usd: { type: "number", description: "Optional maximum allowed USD cost before submit (defaults to GIKY_MAX_USD)." },
        idempotency_key: { type: "string", description: "Optional stable Idempotency-Key (auto-generated if omitted)." },
        wait_seconds: {
          type: "number",
          description: "Optional inline wait ceiling in seconds (0-20; default 20) before returning running handoff.",
        },
        out_path: {
          type: "string",
          description: "Optional sandboxed file path inside GIKY_OUTPUT_DIR/cwd to download the result via GET + exclusive wx if completed inline.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "giky_task_status",
    description:
      "Check status of an existing GikyAPI task (never resubmits). Optionally waits up to 20s and downloads succeeded output to a sandboxed out_path via GET + wx.",
    inputSchema: {
      type: "object",
      required: ["task_id"],
      properties: {
        task_id: { type: "string", description: "Task ID returned by giky_submit_task." },
        wait_seconds: { type: "number", description: "Optional inline poll wait seconds (0-20; default 0)." },
        out_path: { type: "string", description: "Optional sandboxed destination path to save succeeded output via GET + wx." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "giky_upload_file",
    description:
      "Upload a local image or video file (<= 15 MiB) via POST /v1/uploads and return a temporary hosted HTTPS URL for I2V / I2I tasks.",
    inputSchema: {
      type: "object",
      required: ["file_path"],
      properties: {
        file_path: { type: "string", description: "Local file path to upload." },
      },
      additionalProperties: false,
    },
  },
];

function mcpToolOk(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError: false,
  };
}

function mcpToolErr(message, details = null) {
  const payload = { error: message, ...(details ? { details } : {}) };
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError: true,
  };
}

export async function handleMcpToolCall(name, args = {}, ctx = {}) {
  const env = ctx.env || process.env;
  const baseUrl = ctx.baseUrl || resolveBaseUrl(null, env);
  const defaultMaxUsd = ctx.maxUsd ?? (env.GIKY_MAX_USD || null);
  const sandboxDir = ctx.outputDir || env.GIKY_OUTPUT_DIR || process.cwd();
  const inlineWaitMs = Math.max(
    0,
    Math.min(
      MCP_INLINE_WAIT_MS_DEFAULT,
      Number(ctx.submitWaitMs ?? env.GIKY_MCP_INLINE_WAIT_MS ?? MCP_INLINE_WAIT_MS_DEFAULT) || MCP_INLINE_WAIT_MS_DEFAULT,
    ),
  );
  const pollIntervalMs = Math.max(
    20,
    Number(ctx.pollIntervalMs ?? env.GIKY_MCP_POLL_INTERVAL_MS ?? MCP_POLL_INTERVAL_MS_DEFAULT) || MCP_POLL_INTERVAL_MS_DEFAULT,
  );

  try {
    if (name === "giky_list_models") {
      const catalog = await fetchCatalog(baseUrl);
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      let models = catalog.models;
      if (args.kind) models = models.filter((m) => m.kind === args.kind);
      if (args.available_only) models = models.filter((m) => m.generationAvailable === true);
      if (q) {
        models = models.filter((m) =>
          [m.slug, m.name, m.family, m.summary, m.company?.name, ...(m.capabilities || []), ...(m.tags || [])]
            .filter(Boolean)
            .some((field) => String(field).toLowerCase().includes(q)),
        );
      }
      return mcpToolOk({
        currency: catalog.currency || "USD",
        count: models.length,
        models: models.map(summarizeModelRow),
      });
    }

    if (name === "giky_model_schema") {
      if (!args.model || typeof args.model !== "string") {
        return mcpToolErr("Parameter 'model' is required.");
      }
      const catalog = await fetchCatalog(baseUrl);
      const model = findModelInCatalog(catalog, args.model);
      let parameters = model.parameters || {};
      let prices = model.prices || [];
      if (args.operation) {
        inferOperation(model, args.operation, {});
        parameters = { [args.operation]: parameters[args.operation] };
        prices = prices.filter((p) => !p.operation || p.operation === args.operation);
      }
      return mcpToolOk({
        slug: model.slug,
        name: model.name,
        kind: model.kind,
        available: model.generationAvailable === true,
        summary: model.summary || "",
        parameters,
        prices,
      });
    }

    if (name === "giky_balance") {
      const apiKey = requireApiKey(env);
      const res = await apiRequest({ baseUrl, method: "GET", endpoint: "/v1/balance", apiKey });
      if (!res.ok || !res.data) throw buildApiCliError(res, "GET /v1/balance", apiKey);
      return mcpToolOk(res.data);
    }

    if (name === "giky_upload_file") {
      if (!args.file_path || typeof args.file_path !== "string") {
        return mcpToolErr("Parameter 'file_path' is required.");
      }
      const apiKey = requireApiKey(env);
      const uploaded = await uploadLocalFile({ baseUrl, apiKey, filePath: args.file_path, cwd: sandboxDir });
      return mcpToolOk(uploaded);
    }

    if (name === "giky_submit_task") {
      if (!args.model || typeof args.model !== "string") {
        return mcpToolErr("Parameter 'model' is required.");
      }
      if (!args.input || typeof args.input !== "object" || Array.isArray(args.input)) {
        return mcpToolErr("Parameter 'input' must be an object.");
      }

      // 1. Pre-check out_path sandbox + overwrite BEFORE submitting!
      if (args.out_path) {
        resolveSandboxedOutputPath(args.out_path, sandboxDir, env);
      }

      // 2. Fetch live catalog & validate schema locally BEFORE submitting!
      const catalog = await fetchCatalog(baseUrl);
      const model = findModelInCatalog(catalog, args.model);
      const operation = inferOperation(model, args.operation, args.input);
      const opSchema = model.parameters[operation];
      const validation = validateInputAgainstSchema(opSchema, args.input, { allowLocalFileRefs: true, cwd: sandboxDir });
      if (!validation.valid) {
        return mcpToolErr(
          `Local validation failed: ${validation.errors.map((e) => e.message).join(" ")}`,
          { errors: validation.errors },
        );
      }

      // 3. Budget fuse BEFORE uploading or submitting!
      const effectiveMaxUsd = args.max_usd !== undefined ? args.max_usd : defaultMaxUsd;
      const { estimate } = enforceBudgetFuse({ model, operation, input: args.input, maxUsdRaw: effectiveMaxUsd });

      // 4. Require key & resolve any @./file refs
      const apiKey = requireApiKey(env);
      const { input: finalInput } = await resolveInputUploads(args.input, { baseUrl, apiKey, cwd: sandboxDir });

      // 5. Submit with stable Idempotency-Key
      const idempotencyKey =
        typeof args.idempotency_key === "string" && args.idempotency_key.trim()
          ? args.idempotency_key.trim()
          : `giky-cli-${crypto.randomUUID()}`;

      const submitRes = await apiRequest({
        baseUrl,
        method: "POST",
        endpoint: "/v1/tasks",
        apiKey,
        headers: { "Idempotency-Key": idempotencyKey },
        body: { model: model.slug, operation, input: finalInput },
      });
      if (!submitRes.ok || !submitRes.data?.id) {
        throw buildApiCliError(submitRes, "POST /v1/tasks", apiKey);
      }
      const created = submitRes.data;

      // 6. Kie-style 20s two-stage inline wait guard (prevents desktop MCP timeout double-billing!)
      const effectiveInlineWaitMs =
        typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds)
          ? Math.max(0, Math.min(inlineWaitMs, Math.round(args.wait_seconds * 1000)))
          : inlineWaitMs;
      const { task, timedOut } = await pollTask({
        baseUrl,
        apiKey,
        taskId: created.id,
        timeoutMs: effectiveInlineWaitMs,
        pollIntervalMs,
      });

      if (task.status === "succeeded") {
        let downloaded = [];
        if (args.out_path && Array.isArray(task.outputs) && task.outputs.length > 0) {
          downloaded = [];
          for (let i = 0; i < task.outputs.length; i++) {
            const target = deriveIndexedOutputPath(args.out_path, i);
            downloaded.push(await downloadFileGetWx(task.outputs[i], target, { sandboxDir, env }));
          }
        }
        return mcpToolOk({
          task_id: task.id,
          status: task.status,
          model: task.model || model.slug,
          operation,
          outputs: task.outputs || [],
          duration_ms: task.duration_ms ?? null,
          billed_usd: task.billed_usd ?? null,
          expires_at: task.expires_at ?? null,
          estimated_usd: estimate.maxUsd,
          idempotency_key: idempotencyKey,
          ...(downloaded.length > 0 ? { downloaded } : {}),
        });
      }

      if (task.status === "failed") {
        return mcpToolErr(
          `Task ${task.id} failed (${task.error_code || "generation_failed"})${task.error_message ? `: ${task.error_message}` : ""}`,
          {
            task_id: task.id,
            status: "failed",
            error_code: task.error_code || null,
            error_message: task.error_message || null,
          },
        );
      }

      if (task.status === "needs_review") {
        return mcpToolOk({
          task_id: task.id,
          status: "needs_review",
          model: task.model || model.slug,
          operation,
          idempotency_key: idempotencyKey,
          hint: "Task is under reconciliation (needs_review) on GikyAPI. Poll with giky_task_status — do NOT resubmit or assume refund.",
        });
      }

      // Still running/queued/submitting past the 20s inline wait ceiling: clean non-error handoff!
      return mcpToolOk({
        task_id: task.id,
        status: task.status === "queued" || task.status === "submitting" ? "running" : task.status,
        raw_status: task.status,
        model: task.model || model.slug,
        operation,
        idempotency_key: idempotencyKey,
        timed_out_inline_wait: timedOut,
        hint: "Task is running on GikyAPI. Poll with giky_task_status — do NOT resubmit.",
      });
    }

    if (name === "giky_task_status") {
      if (!args.task_id || typeof args.task_id !== "string") {
        return mcpToolErr("Parameter 'task_id' is required.");
      }
      if (args.out_path) {
        resolveSandboxedOutputPath(args.out_path, sandboxDir, env);
      }
      const apiKey = requireApiKey(env);
      const waitSec = Math.max(0, Math.min(20, Number(args.wait_seconds || 0) || 0));

      let task;
      if (waitSec > 0) {
        const res = await pollTask({
          baseUrl,
          apiKey,
          taskId: args.task_id,
          timeoutMs: waitSec * 1000,
          pollIntervalMs,
        });
        task = res.task;
      } else {
        const res = await apiRequest({
          baseUrl,
          method: "GET",
          endpoint: `/v1/tasks/${encodeURIComponent(args.task_id)}`,
          apiKey,
        });
        if (!res.ok || !res.data) throw buildApiCliError(res, `GET /v1/tasks/${args.task_id}`, apiKey);
        task = res.data;
      }

      let downloaded = [];
      if (task.status === "succeeded" && args.out_path && Array.isArray(task.outputs) && task.outputs.length > 0) {
        for (let i = 0; i < task.outputs.length; i++) {
          const target = deriveIndexedOutputPath(args.out_path, i);
          downloaded.push(await downloadFileGetWx(task.outputs[i], target, { sandboxDir, env }));
        }
      }

      return mcpToolOk({
        task_id: task.id,
        model: task.model ?? null,
        status: task.status,
        outputs: task.outputs || [],
        error_code: task.error_code ?? null,
        error_message: task.error_message ?? null,
        duration_ms: task.duration_ms ?? null,
        billed_usd: task.billed_usd ?? null,
        expires_at: task.expires_at ?? null,
        created_at: task.created_at ?? null,
        updated_at: task.updated_at ?? null,
        ...(task.status === "needs_review"
          ? { hint: "Task is under reconciliation (needs_review). Poll again later — do NOT resubmit or assume refund." }
          : {}),
        ...(downloaded.length > 0 ? { downloaded } : {}),
      });
    }

    return mcpToolErr(`Unknown tool: ${name}`);
  } catch (err) {
    const apiKey = resolveApiKey(env);
    const safeMsg = sanitizeSecret(err?.message || String(err), apiKey);
    return mcpToolErr(safeMsg, err instanceof CliError ? { code: err.code, exit_code: err.exitCode, ...(err.details || {}) } : null);
  }
}

export function startMcpStdioServer({
  baseUrl,
  maxUsd = null,
  outputDir = null,
  submitWaitMs = null,
  pollIntervalMs = null,
  env = process.env,
  input = process.stdin,
  output = process.stdout,
}) {
  const inFlight = new Set();
  let useContentLengthFraming = false;
  let buffer = Buffer.alloc(0);

  function sendJsonRpc(message) {
    const payload = JSON.stringify(message);
    if (useContentLengthFraming) {
      const byteLen = Buffer.byteLength(payload, "utf8");
      output.write(`Content-Length: ${byteLen}\r\n\r\n${payload}`);
    } else {
      output.write(payload + "\n");
    }
  }

  async function processRequest(msg) {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
      if (msg && msg.id !== undefined) {
        sendJsonRpc({ jsonrpc: "2.0", id: msg.id, error: { code: -32600, message: "Invalid Request" } });
      }
      return;
    }

    const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;

    // Notifications require no response.
    if (!hasId) {
      return;
    }

    const { id, method, params = {} } = msg;

    try {
      if (method === "initialize") {
        const clientVersion = typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-03-26";
        sendJsonRpc({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: clientVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "giky-mcp", version: CLI_VERSION },
          },
        });
        return;
      }

      if (method === "ping") {
        sendJsonRpc({ jsonrpc: "2.0", id, result: {} });
        return;
      }

      if (method === "tools/list") {
        sendJsonRpc({ jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } });
        return;
      }

      if (method === "tools/call") {
        const toolName = params?.name;
        const toolArgs = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
        const result = await handleMcpToolCall(toolName, toolArgs, {
          baseUrl,
          maxUsd,
          outputDir,
          submitWaitMs,
          pollIntervalMs,
          env,
        });
        sendJsonRpc({ jsonrpc: "2.0", id, result });
        return;
      }

      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    } catch (err) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: sanitizeSecret(err?.message || "Internal error", resolveApiKey(env)) },
      });
    }
  }

  function dispatchMessage(rawJsonText) {
    let msg;
    try {
      msg = JSON.parse(rawJsonText);
    } catch {
      sendJsonRpc({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    // Non-blocking concurrent dispatch: NEVER await inside stdin parser!
    const taskPromise = Promise.resolve()
      .then(() => processRequest(msg))
      .finally(() => {
        inFlight.delete(taskPromise);
      });
    inFlight.add(taskPromise);
  }

  function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading whitespace/newlines
      let start = 0;
      while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a)) start++;
      if (start > 0) buffer = buffer.subarray(start);
      if (buffer.length === 0) break;

      // Auto-detect Content-Length framing vs newline-delimited JSON-RPC
      const headPreview = buffer.subarray(0, Math.min(32, buffer.length)).toString("ascii");
      if (/^Content-Length:/i.test(headPreview)) {
        useContentLengthFraming = true;
        const sepIdx = buffer.indexOf("\r\n\r\n");
        if (sepIdx === -1) break;
        const headerText = buffer.subarray(0, sepIdx).toString("ascii");
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(sepIdx + 4);
          continue;
        }
        const contentLen = Number(match[1]);
        const totalLen = sepIdx + 4 + contentLen;
        if (buffer.length < totalLen) break;
        const bodyText = buffer.subarray(sepIdx + 4, totalLen).toString("utf8");
        buffer = buffer.subarray(totalLen);
        dispatchMessage(bodyText);
        continue;
      }

      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) break;
      const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (line) dispatchMessage(line);
    }
  }

  return new Promise((resolve) => {
    input.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      buffer = Buffer.concat([buffer, buf]);
      drainBuffer();
    });

    input.on("end", async () => {
      const trailing = buffer.toString("utf8").trim();
      if (trailing && !/^Content-Length:/i.test(trailing)) {
        buffer = Buffer.alloc(0);
        dispatchMessage(trailing);
      }
      await Promise.allSettled([...inFlight]);
      resolve();
    });

    input.resume?.();
  });
}

// ---------------------------------------------------------------------------
// Argument parser
// ---------------------------------------------------------------------------

const VALUE_FLAGS = new Set([
  "--key",
  "--base-url",
  "--kind",
  "--operation",
  "--input",
  "--max-usd",
  "--timeout",
  "--poll-interval",
  "--out",
  "--idempotency-key",
  "--client",
  "--mode",
  "--output-dir",
  "--submit-wait-ms",
  "-i",
]);

const BOOLEAN_FLAGS = new Set([
  "--json",
  "--validate",
  "--wait",
  "--write",
  "--available",
  "-h",
  "--help",
  "-v",
  "--version",
]);

export function parseArgs(argv) {
  const positionals = [];
  const flags = {
    inputFields: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    // Handle -i=key=val or --flag=val
    let flagName = token;
    let inlineVal = null;
    if (token.startsWith("--") && token.includes("=")) {
      const idx = token.indexOf("=");
      flagName = token.slice(0, idx);
      inlineVal = token.slice(idx + 1);
    }

    if (BOOLEAN_FLAGS.has(flagName)) {
      if (inlineVal !== null) {
        throw new CliError(`Flag ${flagName} does not take a value.`, EXIT_VALIDATION, { code: "invalid_flag" });
      }
      if (flagName === "-h" || flagName === "--help") flags.help = true;
      else if (flagName === "-v" || flagName === "--version") flags.version = true;
      else flags[flagName.slice(2)] = true;
      continue;
    }

    if (VALUE_FLAGS.has(flagName)) {
      let val = inlineVal;
      if (val === null) {
        if (i + 1 >= argv.length) {
          throw new CliError(`Missing value for flag ${flagName}.`, EXIT_VALIDATION, { code: "missing_flag_value" });
        }
        val = argv[++i];
      }
      if (flagName === "-i") {
        flags.inputFields.push(val);
      } else {
        const camel = flagName.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        flags[camel] = val;
      }
      continue;
    }

    if (token.startsWith("-") && token !== "-") {
      throw new CliError(`Unknown option: ${token}`, EXIT_VALIDATION, { code: "unknown_option" });
    }

    positionals.push(token);
  }

  return { positionals, flags };
}

// ---------------------------------------------------------------------------
// Help text
// ---------------------------------------------------------------------------

function mainHelpText() {
  return `giky v${CLI_VERSION} — Official zero-dependency CLI & local Stdio MCP for GikyAPI

Usage:
  node giky-cli.mjs <command> [options]   (standalone: curl -fsSLO https://gikyapi.com/cli/giky-cli.mjs)
  giky <command> [options]                (when linked on PATH via \`npm link ./cli\`)

Commands:
  login [--key <key>] [--base-url <url>]          Verify and save API key to ~/.config/giky/credentials.json (0600)
  balance                                         Show current prepaid balance in USD and credits ($1 = 100 credits)
  models [query] [--kind video|image]             Browse live /api/catalog (works with zero API key)
  schema <model> [--operation <op>]               Inspect live model parameters, constraints, prices & example command
  run <model> [options]                           Validate, estimate cost, submit & optionally wait/download output
  status <task-id> [--wait] [--out <path>]        Check task status, optionally wait and download output
  setup mcp [--client ...] [--mode hosted|local]  Output or --write MCP client config (claude|codex|cursor|antigravity|all)
  mcp                                             Start local non-blocking Stdio MCP server (20s submit guard)

Common options:
  --json                 Machine-readable JSON output on stdout
  --base-url <url>       Override API base URL (default: https://gikyapi.com)
  -h, --help             Show help (use \`giky run <model> -h\` for live model schema!)
  -v, --version          Print CLI version

Environment:
  GIKY_API_KEY           Primary API key (fallback: AI_API_KEY, then ~/.config/giky/credentials.json)
  GIKY_BASE_URL          Override API base URL (also honors GIKY_API_BASE_URL / AI_API_BASE_URL)
  GIKY_MAX_USD           Pre-submit budget fuse ceiling in USD (exits with code 3 if exceeded)
  GIKY_OUTPUT_DIR        Sandbox root for --out downloads (defaults to current working directory)

Exit codes:
  0  Success
  1  API / network / runtime / failed task error
  2  Local validation / CLI usage / unsafe --out path error
  3  Budget fuse (--max-usd / GIKY_MAX_USD) blocked before submit (zero spend)
`;
}

function runHelpText() {
  return `Usage: giky run <model> [options]

Tip: Run \`giky run <model> -h\` (or \`giky schema <model>\`) to inspect live parameters and copyable examples for a model!

Options:
  --operation <op>          Operation name (e.g. text-to-video, image-to-video, text-to-image; auto-inferred)
  -i <key=val>              Typed input field (repeatable; auto-casts int/bool/array; use @./file.png to upload)
  --input '<json>'          Raw JSON input object (merged before -i flags)
  --validate                Run local schema validation + cost estimate + --out path check, then exit without submitting
  --max-usd <N>             Budget fuse in USD before submit (overrides GIKY_MAX_USD; exits 3 on breach)
  --wait                    Poll until completion (handles needs_review safely without treating it as terminal failure)
  --timeout <sec>           Poll timeout in seconds (default: 600)
  --poll-interval <sec>     Poll interval in seconds (default: 2)
  --out <path>              Sandboxed output file path inside GIKY_OUTPUT_DIR/cwd (implies --wait; GET-only; wx no-overwrite)
  --idempotency-key <key>   Custom Idempotency-Key (default: giky-cli-<uuid>)
  --json                    JSON output on stdout
  --base-url <url>          Override API base URL
`;
}

// ---------------------------------------------------------------------------
// Interactive key prompt for `giky login`
// ---------------------------------------------------------------------------

async function readKeyFromStdin(stdin = process.stdin, stderr = process.stderr) {
  if (!stdin.isTTY) {
    const chunks = [];
    for await (const chunk of stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8").trim();
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: stdin, output: stderr, terminal: true });
    rl._writeToOutput = function writeToOutput(stringToWrite) {
      if (stringToWrite.includes("Enter GikyAPI key:")) {
        stderr.write(stringToWrite);
      }
    };
    rl.question("Enter GikyAPI key: ", (answer) => {
      stderr.write("\n");
      rl.close();
      resolve(answer.trim());
    });
  });
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------

async function cmdLogin(flags, io, env) {
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  let key = typeof flags.key === "string" ? flags.key.trim() : "";
  if (!key) {
    key = (await readKeyFromStdin(io.stdin, io.stderr)) || resolveApiKey(env);
  }
  if (!key || /[\r\n]/.test(key)) {
    throw new CliError("API key is required and must not contain line breaks. Pass --key <key> or pipe via stdin.", EXIT_VALIDATION, {
      code: "invalid_api_key",
    });
  }

  io.status(`Verifying API key against ${baseUrl}...`);
  let verifiedVia = "/v1/balance";
  let balance = null;

  const balRes = await apiRequest({ baseUrl, method: "GET", endpoint: "/v1/balance", apiKey: key, onStatus: io.status });
  if (balRes.ok && balRes.data) {
    balance = balRes.data;
  } else if (balRes.status === 404) {
    // Graceful fallback when /v1/balance is not yet exposed on a deployment.
    io.status("GET /v1/balance returned 404; falling back to GET /v1/tasks?limit=1...");
    verifiedVia = "/v1/tasks?limit=1";
    const taskRes = await apiRequest({
      baseUrl,
      method: "GET",
      endpoint: "/v1/tasks?limit=1",
      apiKey: key,
      onStatus: io.status,
    });
    if (!taskRes.ok) {
      throw buildApiCliError(taskRes, "Key verification (GET /v1/tasks?limit=1)", key);
    }
  } else {
    throw buildApiCliError(balRes, "Key verification (GET /v1/balance)", key);
  }

  const saved = saveCredentials({ apiKey: key, baseUrl }, env);
  const result = {
    ok: true,
    verified_via: verifiedVia,
    base_url: baseUrl,
    credentials_path: saved.path,
    mode: "0600",
    ...(balance ? { balance } : {}),
  };

  if (flags.json) {
    io.out(JSON.stringify(result, null, 2));
  } else {
    io.out(`Authenticated against ${baseUrl} (verified via ${verifiedVia}).`);
    if (balance && balance.usd !== null && balance.usd !== undefined) {
      io.out(`Balance: $${balance.usd} (${balance.credits} credits)`);
    }
    io.out(`Saved credentials (0600) to ${saved.path}`);
  }
  return EXIT_OK;
}

async function cmdBalance(flags, io, env) {
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  const apiKey = requireApiKey(env);
  const res = await apiRequest({ baseUrl, method: "GET", endpoint: "/v1/balance", apiKey, onStatus: io.status });
  if (!res.ok || !res.data) {
    throw buildApiCliError(res, "GET /v1/balance", apiKey);
  }
  const b = res.data;
  if (flags.json) {
    io.out(JSON.stringify(b, null, 2));
  } else {
    const usdText = b.usd === null || b.usd === undefined ? "hidden (unlimited key)" : `$${b.usd}`;
    const creditsText = b.credits === null || b.credits === undefined ? "n/a" : `${b.credits} credits`;
    io.out(`Balance: ${usdText} (${creditsText}) | Currency: ${b.currency || "USD"} | Unlimited key: ${b.unlimited_key ? "yes" : "no"}`);
  }
  return EXIT_OK;
}

async function cmdModels(positionals, flags, io, env) {
  if (flags.kind && flags.kind !== "video" && flags.kind !== "image") {
    throw new CliError(`Invalid --kind "${flags.kind}". Expected "video" or "image".`, EXIT_VALIDATION, {
      code: "invalid_kind",
    });
  }
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  const query = positionals[1] ? positionals[1].trim().toLowerCase() : "";
  const catalog = await fetchCatalog(baseUrl);

  let models = catalog.models;
  if (flags.kind) models = models.filter((m) => m.kind === flags.kind);
  if (flags.available) models = models.filter((m) => m.generationAvailable === true);
  if (query) {
    models = models.filter((m) =>
      [m.slug, m.name, m.family, m.summary, m.company?.name, ...(m.capabilities || []), ...(m.tags || [])]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(query)),
    );
  }

  const summaries = models.map(summarizeModelRow);
  if (flags.json) {
    io.out(JSON.stringify({ currency: catalog.currency || "USD", count: summaries.length, models: summaries }, null, 2));
  } else if (summaries.length === 0) {
    io.out("No matching models found.");
  } else {
    const rows = summaries.map((m) => [
      m.slug,
      m.kind,
      m.available ? "available" : "unavailable",
      m.resolutions.join(",") || "default",
      m.price_range,
    ]);
    io.out(formatTable(["SLUG", "KIND", "STATUS", "RESOLUTIONS", "PRICE RANGE"], rows));
  }
  return EXIT_OK;
}

async function cmdSchema(modelSlug, flags, io, env) {
  if (!modelSlug) {
    throw new CliError("Usage: giky schema <model> [--operation <op>] [--json]", EXIT_VALIDATION, {
      code: "missing_model",
    });
  }
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  const catalog = await fetchCatalog(baseUrl);
  const model = findModelInCatalog(catalog, modelSlug);

  let filterOp = null;
  if (flags.operation) {
    filterOp = inferOperation(model, flags.operation, {});
  }

  if (flags.json) {
    const parameters = filterOp ? { [filterOp]: model.parameters[filterOp] } : model.parameters || {};
    const prices = filterOp
      ? (model.prices || []).filter((p) => !p.operation || p.operation === filterOp)
      : model.prices || [];
    io.out(
      JSON.stringify(
        {
          slug: model.slug,
          name: model.name,
          kind: model.kind,
          available: model.generationAvailable === true,
          summary: model.summary || "",
          operations: Object.keys(parameters),
          parameters,
          prices,
        },
        null,
        2,
      ),
    );
  } else {
    io.out(formatSchemaHuman(model, filterOp));
  }
  return EXIT_OK;
}

async function cmdRun(positionals, flags, io, env) {
  const modelSlug = positionals[1];
  if (flags.help) {
    if (modelSlug) {
      // WaveSpeed/Runware live schema introspection via `giky run <model> -h`!
      return cmdSchema(modelSlug, flags, io, env);
    }
    io.out(runHelpText());
    return EXIT_OK;
  }

  if (!modelSlug) {
    throw new CliError("Missing <model>. Usage: giky run <model> [-i key=val ...] [--validate] [--wait]", EXIT_VALIDATION, {
      code: "missing_model",
    });
  }

  // Validate numeric CLI options early.
  let timeoutSec = 600;
  if (flags.timeout !== undefined) {
    timeoutSec = Number(flags.timeout);
    if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
      throw new CliError(`Invalid --timeout "${flags.timeout}": expected positive seconds.`, EXIT_VALIDATION, {
        code: "invalid_timeout",
      });
    }
  }
  let pollIntervalSec = 2;
  if (flags.pollInterval !== undefined) {
    pollIntervalSec = Number(flags.pollInterval);
    if (!Number.isFinite(pollIntervalSec) || pollIntervalSec <= 0) {
      throw new CliError(`Invalid --poll-interval "${flags.pollInterval}": expected positive seconds.`, EXIT_VALIDATION, {
        code: "invalid_poll_interval",
      });
    }
  }

  let baseInput = {};
  if (flags.input !== undefined) {
    try {
      const parsed = JSON.parse(flags.input);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("must be a JSON object");
      }
      baseInput = parsed;
    } catch (err) {
      throw new CliError(`Invalid --input JSON: ${err.message}`, EXIT_VALIDATION, { code: "invalid_input_json" });
    }
  }

  // Step 1: Validate --out sandbox & non-overwrite BEFORE any network call or spend!
  let validatedOut = null;
  if (flags.out !== undefined) {
    validatedOut = resolveSandboxedOutputPath(flags.out, null, env);
  }

  // Step 2: Fetch live /api/catalog (works with zero API key for --validate!)
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  const catalog = await fetchCatalog(baseUrl);
  const model = findModelInCatalog(catalog, modelSlug);

  // Peek input keys from -i flags to help auto-infer operation cleanly.
  const peekInput = { ...baseInput };
  for (const entry of flags.inputFields) {
    const idx = entry.indexOf("=");
    if (idx > 0) peekInput[entry.slice(0, idx).trim()] = entry.slice(idx + 1);
  }

  const operation = inferOperation(model, flags.operation, peekInput);
  const opSchema = model.parameters[operation];

  // Step 3: Parse typed -i key=val flags against model schema
  const typedInput = applyTypedInputFlags(baseInput, flags.inputFields, opSchema);

  // Step 4: Runware-style local schema validation BEFORE uploading or submitting!
  const validation = validateInputAgainstSchema(opSchema, typedInput, { allowLocalFileRefs: true, cwd: process.cwd() });
  if (!validation.valid) {
    const detailLines = validation.errors.map((e) => `  - ${e.parameter}: ${e.message}`).join("\n");
    throw new CliError(`Local schema validation failed for ${model.slug} (${operation}):\n${detailLines}`, EXIT_VALIDATION, {
      code: "validation_failed",
      details: {
        model: model.slug,
        operation,
        errors: validation.errors,
      },
    });
  }

  // Step 5: Kie-style --max-usd / GIKY_MAX_USD budget fuse BEFORE upload or submit!
  const maxUsdRaw = flags.maxUsd !== undefined ? flags.maxUsd : env.GIKY_MAX_USD;
  const { estimate } = enforceBudgetFuse({ model, operation, input: typedInput, maxUsdRaw });

  // Step 6: Standalone --validate exits 0 here with ZERO network submit!
  if (flags.validate) {
    const result = {
      ok: true,
      valid: true,
      model: model.slug,
      operation,
      input: typedInput,
      estimated_usd: estimate.maxUsd,
      estimated_credits: estimate.maxCredits,
      breakdown: estimate.breakdown,
      ...(validatedOut ? { out_path: validatedOut.targetPath } : {}),
    };
    if (flags.json) {
      io.out(JSON.stringify(result, null, 2));
    } else {
      const priceText =
        estimate.maxMicros !== null
          ? `${microsToDisplay(estimate.maxMicros)} (${estimate.maxCredits} credits)`
          : "unpriced";
      io.out(`Validation PASSED for ${model.slug} (${operation}) — estimated cost: ${priceText}`);
      if (validatedOut) io.out(`Output destination verified: ${validatedOut.targetPath}`);
    }
    return EXIT_OK;
  }

  // Step 7: Require API key and resolve any @./local-file uploads
  const apiKey = requireApiKey(env);
  const { input: finalInput, uploads } = await resolveInputUploads(typedInput, {
    baseUrl,
    apiKey,
    cwd: process.cwd(),
    onStatus: io.status,
  });

  // Step 8: Submit POST /v1/tasks with stable Idempotency-Key
  const idempotencyKey =
    typeof flags.idempotencyKey === "string" && flags.idempotencyKey.trim()
      ? flags.idempotencyKey.trim()
      : `giky-cli-${crypto.randomUUID()}`;

  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    throw new CliError(
      `Invalid --idempotency-key "${idempotencyKey}": must match ^[A-Za-z0-9._:-]{8,128}$`,
      EXIT_VALIDATION,
      { code: "invalid_idempotency_key" },
    );
  }

  io.status(
    `Submitting ${model.slug} (${operation})` +
      (estimate.maxMicros !== null ? ` [est. ${microsToDisplay(estimate.maxMicros)}]` : "") +
      ` with Idempotency-Key ${idempotencyKey}...`,
  );

  const submitRes = await apiRequest({
    baseUrl,
    method: "POST",
    endpoint: "/v1/tasks",
    apiKey,
    headers: { "Idempotency-Key": idempotencyKey },
    body: { model: model.slug, operation, input: finalInput },
    onStatus: io.status,
  });

  if (!submitRes.ok || !submitRes.data?.id) {
    throw buildApiCliError(submitRes, "POST /v1/tasks", apiKey);
  }

  const shouldWait = Boolean(flags.wait || flags.out !== undefined);
  let task = submitRes.data;

  if (!shouldWait) {
    const outObj = {
      ...task,
      model: task.model || model.slug,
      operation,
      idempotency_key: idempotencyKey,
      estimated_usd: estimate.maxUsd,
      ...(uploads.length > 0 ? { uploads } : {}),
    };
    if (flags.json) {
      io.out(JSON.stringify(outObj, null, 2));
    } else {
      io.out(`Task submitted: ${task.id}`);
      io.out(`Status: ${task.status}`);
      io.out(`Check progress: giky status ${task.id} --wait`);
    }
    return EXIT_OK;
  }

  // Step 9: Wait/poll until terminal or timeout (needs_review is NEVER treated as terminal failure!)
  const { task: finalTask, timedOut } = await pollTask({
    baseUrl,
    apiKey,
    taskId: task.id,
    timeoutMs: timeoutSec * 1000,
    pollIntervalMs: pollIntervalSec * 1000,
    onStatus: io.status,
  });
  task = finalTask;

  if (timedOut) {
    const advisory =
      task.status === "needs_review"
        ? "Task is in needs_review (under reconciliation — do NOT resubmit or assume refund)."
        : "Task is still running on GikyAPI — do NOT resubmit.";
    throw new CliError(
      `Timed out after ${timeoutSec}s waiting for task ${task.id} (status: ${task.status}). ${advisory} Check later with: giky status ${task.id}`,
      EXIT_ERROR,
      {
        code: task.status === "needs_review" ? "needs_review_timeout" : "wait_timeout",
        details: { task_id: task.id, status: task.status, idempotency_key: idempotencyKey },
      },
    );
  }

  if (task.status === "failed") {
    throw new CliError(
      `Task ${task.id} failed (${task.error_code || "generation_failed"})${task.error_message ? `: ${task.error_message}` : ""}`,
      EXIT_ERROR,
      {
        code: task.error_code || "generation_failed",
        details: { task_id: task.id, status: "failed", error_code: task.error_code, error_message: task.error_message ?? null },
      },
    );
  }

  // Step 10: Sandboxed GET-only exclusive wx download if --out was provided
  let downloaded = [];
  if (flags.out !== undefined && Array.isArray(task.outputs) && task.outputs.length > 0) {
    for (let i = 0; i < task.outputs.length; i++) {
      const target = deriveIndexedOutputPath(flags.out, i);
      io.status(`Downloading output ${i + 1}/${task.outputs.length} via GET to ${target}...`);
      downloaded.push(await downloadFileGetWx(task.outputs[i], target, { env }));
    }
  }

  const result = {
    ...task,
    model: task.model || model.slug,
    operation,
    idempotency_key: idempotencyKey,
    estimated_usd: estimate.maxUsd,
    ...(uploads.length > 0 ? { uploads } : {}),
    ...(downloaded.length > 0 ? { downloaded } : {}),
  };

  if (flags.json) {
    io.out(JSON.stringify(result, null, 2));
  } else {
    io.out(`Task ${task.id}: ${task.status}`);
    if (task.duration_ms != null) io.out(`Duration: ${(task.duration_ms / 1000).toFixed(1)}s`);
    if (task.billed_usd != null) io.out(`Billed: $${task.billed_usd}`);
    for (const url of task.outputs || []) io.out(`Output URL: ${url}`);
    for (const f of downloaded) io.out(`Saved: ${f.path} (${f.bytes} bytes)`);
  }
  return EXIT_OK;
}

async function cmdStatus(positionals, flags, io, env) {
  const taskId = positionals[1];
  if (!taskId || /[\s/?#\\]/.test(taskId)) {
    throw new CliError("Usage: giky status <task-id> [--wait] [--timeout <sec>] [--out <path>] [--json]", EXIT_VALIDATION, {
      code: "invalid_task_id",
    });
  }

  let timeoutSec = 600;
  if (flags.timeout !== undefined) {
    timeoutSec = Number(flags.timeout);
    if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
      throw new CliError(`Invalid --timeout "${flags.timeout}": expected positive seconds.`, EXIT_VALIDATION, {
        code: "invalid_timeout",
      });
    }
  }
  let pollIntervalSec = 2;
  if (flags.pollInterval !== undefined) {
    pollIntervalSec = Number(flags.pollInterval);
    if (!Number.isFinite(pollIntervalSec) || pollIntervalSec <= 0) {
      throw new CliError(`Invalid --poll-interval "${flags.pollInterval}": expected positive seconds.`, EXIT_VALIDATION, {
        code: "invalid_poll_interval",
      });
    }
  }

  // Validate --out sandbox & overwrite BEFORE network calls!
  if (flags.out !== undefined) {
    resolveSandboxedOutputPath(flags.out, null, env);
  }

  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  const apiKey = requireApiKey(env);
  const shouldWait = Boolean(flags.wait || flags.out !== undefined);

  let task;
  if (shouldWait) {
    const { task: finalTask, timedOut } = await pollTask({
      baseUrl,
      apiKey,
      taskId,
      timeoutMs: timeoutSec * 1000,
      pollIntervalMs: pollIntervalSec * 1000,
      onStatus: io.status,
    });
    task = finalTask;
    if (timedOut) {
      const advisory =
        task.status === "needs_review"
          ? "Task is in needs_review (under reconciliation — do NOT resubmit or assume refund)."
          : "Task is still running on GikyAPI — do NOT resubmit.";
      throw new CliError(
        `Timed out after ${timeoutSec}s waiting for task ${taskId} (status: ${task.status}). ${advisory}`,
        EXIT_ERROR,
        {
          code: task.status === "needs_review" ? "needs_review_timeout" : "wait_timeout",
          details: { task_id: taskId, status: task.status },
        },
      );
    }
    if (task.status === "failed") {
      throw new CliError(
        `Task ${task.id} failed (${task.error_code || "generation_failed"})${task.error_message ? `: ${task.error_message}` : ""}`,
        EXIT_ERROR,
        {
          code: task.error_code || "generation_failed",
          details: { task_id: task.id, status: "failed", error_code: task.error_code, error_message: task.error_message ?? null },
        },
      );
    }
  } else {
    const res = await apiRequest({
      baseUrl,
      method: "GET",
      endpoint: `/v1/tasks/${encodeURIComponent(taskId)}`,
      apiKey,
      onStatus: io.status,
    });
    if (!res.ok || !res.data) {
      throw buildApiCliError(res, `GET /v1/tasks/${taskId}`, apiKey);
    }
    task = res.data;
  }

  let downloaded = [];
  if (task.status === "succeeded" && flags.out !== undefined && Array.isArray(task.outputs) && task.outputs.length > 0) {
    for (let i = 0; i < task.outputs.length; i++) {
      const target = deriveIndexedOutputPath(flags.out, i);
      io.status(`Downloading output ${i + 1}/${task.outputs.length} via GET to ${target}...`);
      downloaded.push(await downloadFileGetWx(task.outputs[i], target, { env }));
    }
  }

  const outObj = {
    ...task,
    ...(task.status === "needs_review"
      ? {
          non_terminal: true,
          hint: "Task is under reconciliation (needs_review). Do NOT resubmit or assume a refund; poll again later.",
        }
      : {}),
    ...(downloaded.length > 0 ? { downloaded } : {}),
  };

  if (flags.json) {
    io.out(JSON.stringify(outObj, null, 2));
  } else {
    io.out(`Task: ${task.id}`);
    if (task.model) io.out(`Model: ${task.model}`);
    io.out(`Status: ${task.status}`);
    if (task.status === "needs_review") {
      io.out(`Note: Under reconciliation (non-terminal). Do NOT resubmit or assume a refund; poll again later.`);
    }
    if (task.error_code || task.error_message) {
      io.out(
        `Error: ${[task.error_code, task.error_message].filter(Boolean).join(" — ")}`,
      );
    }
    if (task.duration_ms != null) io.out(`Duration: ${(task.duration_ms / 1000).toFixed(1)}s`);
    if (task.billed_usd != null) io.out(`Billed: $${task.billed_usd}`);
    if (task.expires_at) io.out(`Outputs expire: ${task.expires_at}`);
    for (const url of task.outputs || []) io.out(`Output URL: ${url}`);
    for (const f of downloaded) io.out(`Saved: ${f.path} (${f.bytes} bytes)`);
  }
  return EXIT_OK;
}

async function cmdSetup(positionals, flags, io, env) {
  const sub = positionals[1];
  if (sub !== "mcp") {
    throw new CliError(
      "Usage: giky setup mcp [--client claude|codex|cursor|antigravity|all] [--mode hosted|local] [--write] [--json]",
      EXIT_VALIDATION,
      { code: "invalid_setup_target" },
    );
  }
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  const configs = buildMcpConfigs({
    client: flags.client || "all",
    mode: flags.mode || "hosted",
    baseUrl,
    cwd: process.cwd(),
    env,
  });

  const written = [];
  if (flags.write) {
    for (const cfg of configs) {
      writeMcpConfigEntry(cfg);
      written.push(cfg.file);
    }
  }

  if (flags.json) {
    io.out(
      JSON.stringify(
        {
          ok: true,
          mode: flags.mode || "hosted",
          written,
          configs: configs.map((c) => ({
            client: c.client,
            mode: c.mode,
            format: c.format,
            file: c.file,
            snippet: c.snippet,
            ...(c.cli_hint ? { cli_hint: c.cli_hint } : {}),
          })),
        },
        null,
        2,
      ),
    );
  } else {
    for (const cfg of configs) {
      io.out(`=== ${cfg.client} (${cfg.mode}) -> ${cfg.file} ===`);
      io.out(cfg.snippet);
      if (cfg.cli_hint) {
        io.out(`# Or via CLI:\n${cfg.cli_hint}`);
      }
      if (flags.write) {
        io.out(`[written] Merged into ${cfg.file}`);
      }
      io.out("");
    }
  }
  return EXIT_OK;
}

async function cmdMcp(flags, io, env) {
  const baseUrl = resolveBaseUrl(flags.baseUrl, env);
  let maxUsd = flags.maxUsd ?? (env.GIKY_MAX_USD || null);
  if (maxUsd !== null && maxUsd !== undefined && maxUsd !== "") {
    usdToMicros(maxUsd, "--max-usd");
  }
  let submitWaitMs = null;
  if (flags.submitWaitMs !== undefined) {
    submitWaitMs = Number(flags.submitWaitMs);
    if (!Number.isFinite(submitWaitMs) || submitWaitMs < 0) {
      throw new CliError(`Invalid --submit-wait-ms "${flags.submitWaitMs}"`, EXIT_VALIDATION, {
        code: "invalid_submit_wait_ms",
      });
    }
  }

  await startMcpStdioServer({
    baseUrl,
    maxUsd,
    outputDir: flags.outputDir || env.GIKY_OUTPUT_DIR || process.cwd(),
    submitWaitMs,
    env,
    input: io.stdin,
    output: io.stdout,
  });
  return EXIT_OK;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function runCli(argv, { env = process.env, stdin = process.stdin, stdout = process.stdout, stderr = process.stderr } = {}) {
  let jsonMode = argv.includes("--json");
  let flagKeySecret = null;
  const io = {
    stdin,
    stdout,
    stderr,
    out(line) {
      stdout.write(String(line) + "\n");
    },
    status(line) {
      stderr.write(String(line) + "\n");
    },
  };

  try {
    const { positionals, flags } = parseArgs(argv);
    jsonMode = Boolean(flags.json);
    if (typeof flags.key === "string" && flags.key.trim()) {
      flagKeySecret = flags.key.trim();
    }

    if (flags.version && positionals.length === 0) {
      if (jsonMode) io.out(JSON.stringify({ name: "giky", version: CLI_VERSION }));
      else io.out(CLI_VERSION);
      return EXIT_OK;
    }

    const cmd = positionals[0];

    if (!cmd || (flags.help && cmd !== "run")) {
      io.out(mainHelpText());
      return EXIT_OK;
    }

    switch (cmd) {
      case "login":
        return await cmdLogin(flags, io, env);
      case "balance":
        return await cmdBalance(flags, io, env);
      case "models":
        return await cmdModels(positionals, flags, io, env);
      case "schema":
        return await cmdSchema(positionals[1], flags, io, env);
      case "run":
        return await cmdRun(positionals, flags, io, env);
      case "status":
        return await cmdStatus(positionals, flags, io, env);
      case "setup":
        return await cmdSetup(positionals, flags, io, env);
      case "mcp":
        return await cmdMcp(flags, io, env);
      default:
        throw new CliError(`Unknown command "${cmd}". Run \`giky --help\` for available commands.`, EXIT_VALIDATION, {
          code: "unknown_command",
        });
    }
  } catch (err) {
    const apiKey = resolveApiKey(env);
    const exitCode = err instanceof CliError ? err.exitCode : EXIT_ERROR;
    const code = err instanceof CliError ? err.code : "unexpected_error";
    let message = sanitizeSecret(err?.message || String(err), apiKey);
    message = sanitizeSecret(message, flagKeySecret);
    const details = err instanceof CliError ? err.details : null;

    if (jsonMode) {
      stdout.write(
        JSON.stringify(
          {
            ok: false,
            exit_code: exitCode,
            error: {
              code,
              message,
              ...(details ? { details } : {}),
            },
          },
          null,
          2,
        ) + "\n",
      );
    } else {
      stderr.write(`Error (${code}): ${message}\n`);
    }
    return exitCode;
  }
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
