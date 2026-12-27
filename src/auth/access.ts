import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AccessIdentity, Env } from "../types";

function getCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get("Cookie") ?? "";
  for (const segment of cookie.split(";")) {
    const [key, ...value] = segment.trim().split("=");
    if (key === name) return value.join("=") || null;
  }
  return null;
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Verify Cloudflare Access at the edge before touching tenant-scoped storage. */
export async function getAccessIdentity(request: Request, env: Env): Promise<AccessIdentity | null> {
  const isAuthorizationPage = new URL(request.url).pathname === "/authorize";
  const audience = isAuthorizationPage ? env.CF_ACCESS_AUD_AUTH : env.CF_ACCESS_AUD_CONSOLE;
  if (!env.CF_ACCESS_TEAM_DOMAIN || !audience) return null;

  const token =
    request.headers.get("Cf-Access-Jwt-Assertion") ??
    getCookie(request, "CF_Authorization");
  if (!token) return null;

  const teamDomain = env.CF_ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const issuer = "https://" + teamDomain;
  let jwks = jwksCache.get(issuer);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"));
    jwksCache.set(issuer, jwks);
  }

  try {
    const verified = await jwtVerify(token, jwks, { issuer, audience });
    const subject = verified.payload.sub;
    const email = verified.payload.email;
    if (typeof subject !== "string" || typeof email !== "string") return null;
    return {
      subject,
      email: email.toLowerCase(),
      name: typeof verified.payload.name === "string" ? verified.payload.name : undefined,
    };
  } catch {
    return null;
  }
}
