import { z } from "zod";

export const MODEL_FIELDS = {
  "res.partner": [
    "id", "name", "email", "phone", "mobile", "website", "company_type",
    "is_company", "country_id", "write_date",
  ],
  "crm.lead": [
    "id", "name", "type", "stage_id", "expected_revenue", "probability",
    "partner_id", "email_from", "phone", "write_date",
  ],
} as const;

export type AllowedModel = keyof typeof MODEL_FIELDS;

export const WRITE_FIELDS: Record<AllowedModel, readonly string[]> = {
  "res.partner": ["name", "email", "phone", "mobile", "website"],
  "crm.lead": ["name", "email_from", "phone", "expected_revenue", "probability"],
};

export const allowedModelSchema = z.enum(["res.partner", "crm.lead"]);

const OPERATORS = new Set(["=", "!=", ">", ">=", "<", "<=", "like", "ilike", "in", "not in"]);

export function validateModel(model: string): asserts model is AllowedModel {
  if (!Object.prototype.hasOwnProperty.call(MODEL_FIELDS, model)) {
    throw new Error("This Odoo model is not enabled by the gateway policy.");
  }
}

export function sanitizeFields(model: AllowedModel, fields: string[]): string[] {
  const allowed = new Set<string>(MODEL_FIELDS[model]);
  const selected = fields.length ? fields : ["id", "name"];
  if (selected.length > 20) throw new Error("A maximum of 20 fields can be requested.");
  for (const field of selected) {
    if (!allowed.has(field)) throw new Error(`Field "${field}" is not allowed for ${model}.`);
  }
  return [...new Set(selected)];
}

/** Restrict domains to bounded, flat AND clauses with approved fields/operators. */
export function sanitizeDomain(model: AllowedModel, domain: unknown): unknown[][] {
  validateModel(model);
  if (domain === undefined || domain === null) return [];
  if (!Array.isArray(domain) || domain.length > 30) {
    throw new Error("Domain must be an array containing at most 30 conditions.");
  }
  const allowedFields = new Set<string>(MODEL_FIELDS[model]);
  return domain.map((condition) => {
    if (!Array.isArray(condition) || condition.length !== 3) {
      throw new Error("Only flat [field, operator, value] domain conditions are supported.");
    }
    const [field, operator, value] = condition;
    if (typeof field !== "string" || !allowedFields.has(field)) throw new Error("Domain field is not allowed.");
    if (typeof operator !== "string" || !OPERATORS.has(operator)) throw new Error("Domain operator is not allowed.");
    const validScalar = ["string", "number", "boolean"].includes(typeof value);
    const validList = Array.isArray(value) && value.length <= 100 &&
      value.every((item) => ["string", "number", "boolean"].includes(typeof item));
    if (!validScalar && !validList) throw new Error("Domain value must be a scalar or a bounded list of scalars.");
    if (typeof value === "string" && value.length > 500) throw new Error("Domain value is too long.");
    return [field, operator, value];
  });
}

export function validateOdooBaseUrl(raw: string, allowlist: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Odoo URL must be a valid absolute URL.");
  }
  const allowedHosts = allowlist.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!allowedHosts.length) throw new Error("ODOO_HOST_ALLOWLIST must contain explicitly trusted hostnames.");

  // The allowlist accepts hostnames only: no schemes, paths, ports, wildcards or credentials.
  for (const allowedHost of allowedHosts) {
    if (
      allowedHost.includes("://") || allowedHost.includes("/") || allowedHost.includes(":") ||
      allowedHost.includes("*") || allowedHost === "localhost" || allowedHost.endsWith(".localhost") ||
      /^[0-9.]+$/.test(allowedHost)
    ) {
      throw new Error("ODOO_HOST_ALLOWLIST entries must be exact public DNS hostnames without scheme, port or wildcard.");
    }
  }

  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
    (url.port && url.port !== "443") || !allowedHosts.includes(host) ||
    host === "localhost" || host.endsWith(".localhost") ||
    /^[0-9.]+$/.test(host) || host.includes(":") ||
    url.pathname.includes("\\")
  ) {
    throw new Error("Odoo URL must use HTTPS and an exact hostname in ODOO_HOST_ALLOWLIST.");
  }

  // Preserve an Odoo reverse-proxy subpath instead of silently dropping it.
  const basePath = url.pathname.replace(/\/+$/, "");
  return url.origin + basePath;
}

export function validateWriteValues(model: AllowedModel, values: Record<string, unknown>): Record<string, unknown> {
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Values must be an object.");
  const allowed = new Set<string>(WRITE_FIELDS[model]);
  const entries = Object.entries(values);
  if (!entries.length || entries.length > 10) throw new Error("Provide between 1 and 10 fields.");
  const clean: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (!allowed.has(key)) throw new Error(`Write access to field "${key}" is not allowed.`);
    if (!(value === null || ["string", "number", "boolean"].includes(typeof value))) {
      throw new Error("Only scalar field values are supported in the approval workflow.");
    }
    if (typeof value === "string" && value.length > 2_000) throw new Error("Field value is too long.");
    clean[key] = value;
  }
  return clean;
}
