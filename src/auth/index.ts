import {
  AuthorizationError,
  CimdFetchError,
  OAuthAuthorizationServer,
  type ConsentDescription,
} from "@cloudflare/workers-oauth-provider";
import { WorkerEntrypoint, env as cloudflareEnv } from "cloudflare:workers";
import { getAccessIdentity } from "./access";
import type { Env } from "../types";

const authEnv = cloudflareEnv as unknown as Env;
const issuer = authEnv.ISSUER || "https://auth.example.com";
const mcpResource = authEnv.MCP_SERVER_URL || "https://mcp.example.com/mcp";
const supportedScopes = ["odoo:read", "odoo:write", "offline_access"];

const authorizationServer = new OAuthAuthorizationServer<Env>({
  issuer,
  resources: [mcpResource],
  scopesSupported: supportedScopes,
  // MCP clients can use their HTTPS Client ID Metadata Document. The
  // global_fetch_strictly_public flag in wrangler.auth.jsonc protects CIMD fetches.
  clientIdMetadataDocumentEnabled: true,
});

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => "&#" + character.charCodeAt(0) + ";");
}

function renderConsent(details: ConsentDescription, handle: string): string {
  const name = escapeHtml(details.clientName);
  const publisher = details.clientDomain
    ? "Published by <strong>" + escapeHtml(details.clientDomain) + "</strong>."
    : "This client registered its own name; the name is not independently verified.";
  const scopes = details.scope.map((scope) => {
    const safe = escapeHtml(scope);
    const checked = scope === "odoo:read" ? " checked" : "";
    const description = scope === "odoo:read"
      ? "Read approved Odoo partner and CRM data"
      : scope === "odoo:write"
        ? "Request updates that still require separate human approval"
        : "Allow the client to refresh its authorization";
    return '<label class="scope"><input type="checkbox" name="scope" value="' + safe + '"' + checked + '><span><b>' + safe + '</b><small>' + description + "</small></span></label>";
  }).join("");

  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Authorize ' + name + ' · Odoo MCP Gateway</title><style>' +
    '*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f3f6fb;color:#172033;font:15px/1.55 system-ui,sans-serif;display:grid;place-items:center;padding:24px}' +
    'main{width:min(100%,560px);background:#fff;border:1px solid #e2e8f0;border-radius:22px;padding:34px;box-shadow:0 20px 60px #0b18301a}' +
    '.mark{width:44px;height:44px;border-radius:13px;background:#142b52;color:#7de3d1;display:grid;place-items:center;font-weight:900;font-size:20px}' +
    'h1{font-size:25px;line-height:1.2;margin:22px 0 8px}p{color:#61708a}.notice{background:#f3f7fb;border:1px solid #e2e8f0;padding:14px;border-radius:12px;margin:20px 0;font-size:13px}' +
    '.notice strong{color:#16233c}fieldset{border:0;padding:0;margin:22px 0}legend{font-weight:700;margin-bottom:12px}.scope{display:flex;align-items:flex-start;gap:12px;border:1px solid #e1e7ef;border-radius:12px;padding:13px;margin:9px 0}' +
    '.scope input{margin-top:5px;accent-color:#087f83}.scope span{display:grid}.scope small{color:#64748b;margin-top:2px}.actions{display:flex;gap:10px;margin-top:24px}' +
    '.actions button{border:0;border-radius:11px;padding:12px 18px;font-weight:700;cursor:pointer}.approve{background:#087f83;color:white;flex:1}.deny{background:#eef2f7;color:#334155}.foot{font-size:12px;color:#8390a5;margin-top:20px}' +
    '</style></head><body><main><div class="mark">O</div><h1>Allow ' + name + ' to access your Odoo Gateway?</h1><p>' + publisher +
    '</p><div class="notice">Access will be sent to <strong>' + escapeHtml(details.redirectHost) + '</strong>. Review requested permissions before continuing.</div>' +
    (details.redirectIsLoopback ? '<div class="notice"><strong>Local application:</strong> this sends authorization to an app on your computer. Continue only if you just initiated this connection.</div>' : "") +
    '<form method="post"><input type="hidden" name="handle" value="' + escapeHtml(handle) + '"><fieldset><legend>Permissions requested</legend>' + scopes +
    '</fieldset><div class="actions"><button class="approve" name="decision" value="approve">Allow access</button><button class="deny" name="decision" value="deny">Deny</button></div></form>' +
    '<p class="foot">Tokens are limited to this gateway. Odoo writes require a separate human approval in the dashboard.</p></main></body></html>';
}

function authorizationFailure(error: unknown): Response {
  if (error instanceof AuthorizationError) {
    // The provider sets redirectTo only after validating both the client and the
    // exact redirect URI. Never construct OAuth redirects from untrusted input.
    if (error.redirectTo) return Response.redirect(error.redirectTo, 302);
    return new Response(error.description, {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (error instanceof CimdFetchError) {
    return new Response("This OAuth client could not be verified. Check its Client ID Metadata Document and try again.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  console.error(JSON.stringify({
    event: "oauth_authorization_error",
    errorName: error instanceof Error ? error.name : "UnknownError",
  }));
  return new Response("The authorization service encountered an internal error.", {
    status: 500,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export class AuthServer extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/authorize") {
      return authorizationServer.fetch(request, this.env, this.ctx);
    }

    const identity = await getAccessIdentity(request, this.env);
    if (!identity) {
      return new Response("Sign in through the configured Cloudflare Access application to authorize this gateway.", {
        status: 401,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const oauth = authorizationServer.getOAuthApi(this.env);
    try {
      if (request.method === "GET") {
        const authRequest = await oauth.parseAuthRequest(request);
        // Resolve client details before creating the one-time browser-bound
        // consent handle. beginConsent adds anti-forgery and no-framing headers.
        const details = await oauth.describeConsent(authRequest);
        const consent = await oauth.beginConsent(authRequest);
        consent.headers.set("Content-Type", "text/html; charset=utf-8");
        consent.headers.set("Cache-Control", "no-store");
        return new Response(renderConsent(details, consent.handle), {
          status: 200,
          headers: consent.headers,
        });
      }

      if (request.method === "POST") {
        const form = await request.formData();
        const handle = String(form.get("handle") ?? "");
        const decision = String(form.get("decision") ?? "");
        if (!handle || !["approve", "deny"].includes(decision)) {
          return new Response("Invalid consent submission.", { status: 400 });
        }

        if (decision === "deny") {
          const denied = await oauth.denyConsent(request, handle);
          denied.headers.set("Cache-Control", "no-store");
          return new Response(null, { status: 302, headers: denied.headers });
        }

        const selectedScopes = form.getAll("scope").map(String);
        const approved = await oauth.approveConsent(request, handle, { scope: selectedScopes });
        const grantedScopes = approved.request.scope;
        if (!grantedScopes.includes("odoo:read")) {
          return new Response("The Odoo read permission is required. Restart authorization and approve it.", {
            status: 400,
            headers: { "Cache-Control": "no-store" },
          });
        }

        const { redirectTo } = await oauth.completeAuthorization({
          request: approved.request,
          userId: identity.subject,
          metadata: { email: identity.email },
          scope: grantedScopes,
          props: {
            userId: identity.subject,
            tenantId: identity.subject,
            email: identity.email,
            role: "owner",
            grantedScopes,
          },
        });
        approved.headers.set("Location", redirectTo);
        approved.headers.set("Cache-Control", "no-store");
        return new Response(null, { status: 302, headers: approved.headers });
      }

      return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, POST" } });
    } catch (error) {
      return authorizationFailure(error);
    }
  }

  validateToken(resource: string, token: string) {
    return authorizationServer.validateToken(resource, token, this.env);
  }
}
