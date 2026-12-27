#!/usr/bin/env node
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const strict = process.argv.includes("--strict");
const errors = [];
const warnings = [];
const ok = [];
const isPlaceholder = (value) => /REPLACE_WITH|YOUR-TEAM|example\.com|example\.test/i.test(String(value ?? ""));

function fail(label, detail) {
  errors.push({ label, detail });
}
function warn(label, detail) {
  warnings.push({ label, detail });
}
async function readJson(relativePath) {
  try {
    return JSON.parse(await readFile(path.join(root, relativePath), "utf8"));
  } catch (error) {
    fail(relativePath, error instanceof Error ? error.message : "Unable to read JSON configuration.");
    return null;
  }
}
function primaryCustomDomain(config, label) {
  const route = config?.routes?.find((entry) => entry.custom_domain && typeof entry.pattern === "string");
  if (!route) fail(label, "A custom-domain route is required.");
  return route?.pattern?.toLowerCase();
}
function getHttpsHost(value, label) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") fail(label, "Must use HTTPS outside local development.");
    return url.hostname.toLowerCase();
  } catch {
    fail(label, "Must be a valid absolute URL.");
    return undefined;
  }
}
async function readDevVars() {
  try {
    const content = await readFile(path.join(root, ".dev.vars"), "utf8");
    return Object.fromEntries(
      content.split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
          const separator = line.indexOf("=");
          return separator < 0
            ? [line, ""]
            : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
        }),
    );
  } catch {
    return {};
  }
}

const resource = await readJson("wrangler.jsonc");
const auth = await readJson("wrangler.auth.jsonc");
if (!resource || !auth) {
  console.error("Configuration doctor failed: unreadable Wrangler config.");
  process.exit(1);
}

if (resource.name !== "odoo-mcp-gateway") fail("resource Worker name", "Expected odoo-mcp-gateway.");
if (auth.name !== "odoo-mcp-auth") fail("authorization Worker name", "Expected odoo-mcp-auth.");
if (resource.main !== "src/index.ts") fail("resource entry point", "Expected src/index.ts.");
if (auth.main !== "src/auth/index.ts") fail("authorization entry point", "Expected src/auth/index.ts.");
if (resource.workers_dev !== false || auth.workers_dev !== false) {
  fail("workers_dev", "Both Workers should use workers_dev=false and the configured custom domains.");
}

const mcpHost = primaryCustomDomain(resource, "resource domain");
const authHost = primaryCustomDomain(auth, "authorization domain");
const resourceHosts = (resource.routes || [])
  .filter((route) => route.custom_domain)
  .map((route) => String(route.pattern).toLowerCase());
const consoleHost = resourceHosts.find((host) => host !== mcpHost);
if (!consoleHost) fail("console domain", "The resource Worker needs a second custom domain for the console.");
for (const [label, host] of [["MCP domain", mcpHost], ["console domain", consoleHost], ["authorization domain", authHost]]) {
  if (host && isPlaceholder(host)) warn(label, "Replace the example hostname with a domain in your own Cloudflare zone.");
}

const mcpResourceHost = getHttpsHost(resource.vars?.MCP_SERVER_URL, "MCP_SERVER_URL");
const issuerHost = getHttpsHost(resource.vars?.AUTH_SERVER_URL, "AUTH_SERVER_URL");
if (mcpResourceHost && mcpHost && mcpResourceHost !== mcpHost) {
  fail("MCP resource hostname", "MCP_SERVER_URL host must match the MCP custom domain.");
}
if (issuerHost && authHost && issuerHost !== authHost) {
  fail("OAuth issuer hostname", "AUTH_SERVER_URL host must match the authorization Worker domain.");
}
if (auth.vars?.MCP_SERVER_URL !== resource.vars?.MCP_SERVER_URL) {
  fail("MCP resource consistency", "Both Workers must use the exact same MCP_SERVER_URL.");
}
if (auth.vars?.ISSUER !== resource.vars?.AUTH_SERVER_URL) {
  fail("OAuth issuer consistency", "ISSUER and AUTH_SERVER_URL must match exactly.");
}

const gatewayHosts = String(resource.vars?.GATEWAY_HOSTS ?? "")
  .split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
if (mcpHost && !gatewayHosts.includes(mcpHost)) fail("GATEWAY_HOSTS", "Must include the MCP hostname.");
if (consoleHost && !gatewayHosts.includes(consoleHost)) fail("GATEWAY_HOSTS", "Must include the console hostname.");

const authBinding = resource.services?.find((binding) => binding.binding === "AUTH_SERVER");
if (!authBinding || authBinding.service !== auth.name || authBinding.entrypoint !== "AuthServer") {
  fail("AUTH_SERVER Service Binding", "It must point to odoo-mcp-auth / AuthServer.");
}
const d1 = resource.d1_databases?.find((binding) => binding.binding === "DB");
const oauthKv = auth.kv_namespaces?.find((binding) => binding.binding === "OAUTH_KV");
if (!d1) fail("D1 binding", "Resource Worker must bind D1 as DB.");
if (!oauthKv) fail("OAuth KV binding", "Authorization Worker must bind KV as OAUTH_KV.");

if (!d1?.database_id || isPlaceholder(d1.database_id)) {
  warn("D1 database ID", "Create the odoo-gateway D1 database and copy its ID into wrangler.jsonc.");
} else ok.push("D1 binding configured");
if (!oauthKv?.id || isPlaceholder(oauthKv.id)) {
  warn("OAuth KV namespace ID", "Create the OAUTH_KV namespace and copy its ID into wrangler.auth.jsonc.");
} else ok.push("OAuth KV binding configured");

if (!resource.vars?.ODOO_HOST_ALLOWLIST?.trim()) {
  warn("Odoo host allowlist", "Add exact Odoo DNS hostnames before users add connections.");
} else {
  const hosts = resource.vars.ODOO_HOST_ALLOWLIST.split(",").map((host) => host.trim()).filter(Boolean);
  if (hosts.some((host) => host.includes("://") || host.includes("/") || host.includes(":") || host.includes("*"))) {
    fail("ODOO_HOST_ALLOWLIST", "Use exact DNS hostnames only: no scheme, path, port or wildcard.");
  } else ok.push("Odoo host allowlist format");
}

if (!resource.vars?.CF_ACCESS_TEAM_DOMAIN || isPlaceholder(resource.vars.CF_ACCESS_TEAM_DOMAIN)) {
  warn("Cloudflare Access team domain", "Set the Cloudflare Access team domain in both Worker configs.");
}
if (auth.vars?.CF_ACCESS_TEAM_DOMAIN !== resource.vars?.CF_ACCESS_TEAM_DOMAIN) {
  fail("Cloudflare Access team domain consistency", "Both Workers must use the same CF_ACCESS_TEAM_DOMAIN.");
}
if (!resource.vars?.CF_ACCESS_AUD_CONSOLE || isPlaceholder(resource.vars.CF_ACCESS_AUD_CONSOLE)) {
  warn("Console Access audience", "Create the console Access application and copy its AUD.");
}
if (!auth.vars?.CF_ACCESS_AUD_AUTH || isPlaceholder(auth.vars.CF_ACCESS_AUD_AUTH)) {
  warn("Authorization Access audience", "Create the /authorize Access application and copy its separate AUD.");
}

const requiredFlags = ["global_fetch_strictly_public"];
for (const [label, config] of [["resource", resource], ["authorization", auth]]) {
  for (const flag of requiredFlags) {
    if (!(config.compatibility_flags || []).includes(flag)) {
      fail(label + " compatibility flags", "Missing " + flag + ".");
    }
  }
}
if (resource.vars?.CREDENTIAL_ENCRYPTION_KEY) {
  fail("credential key configuration", "Do not put CREDENTIAL_ENCRYPTION_KEY in plain Wrangler vars; use a Worker Secret.");
}

const assetsDirectory = resource.assets?.directory;
if (!assetsDirectory) {
  fail("static assets", "Configure the ASSETS directory.");
} else {
  try {
    await access(path.join(root, assetsDirectory, "index.html"));
    ok.push("dashboard assets");
  } catch {
    fail("dashboard assets", "The configured asset directory must contain index.html.");
  }
}

const devVars = await readDevVars();
if (devVars.CREDENTIAL_ENCRYPTION_KEY) {
  if (!/^[a-fA-F0-9]{64}$/.test(devVars.CREDENTIAL_ENCRYPTION_KEY)) {
    fail("local encryption key", "CREDENTIAL_ENCRYPTION_KEY must be exactly 64 hexadecimal characters.");
  } else {
    ok.push("local encryption key format");
  }
}

for (const label of ok) console.log("✓ " + label);
for (const warning of warnings) console.log((strict ? "✗ " : "⚠ ") + warning.label + ": " + warning.detail);
for (const error of errors) console.error("✗ " + error.label + ": " + error.detail);
if (errors.length || (strict && warnings.length)) {
  console.error(strict ? "Doctor failed: deployment configuration is incomplete." : "Doctor found configuration errors.");
  process.exit(1);
}
console.log(strict ? "Deployment configuration is ready." : "Doctor completed. Warnings are setup items, not test failures.");
