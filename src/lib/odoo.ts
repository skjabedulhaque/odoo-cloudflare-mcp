import type { OdooConnection } from "../types";

export class OdooApiError extends Error {
  constructor(message: string, readonly code: string, readonly status?: number) {
    super(message);
    this.name = "OdooApiError";
  }
}

function timeoutSignal(): AbortSignal {
  return AbortSignal.timeout(15_000);
}

async function readJson(response: Response): Promise<unknown> {
  const raw = await response.text();
  if (raw.length > 2_000_000) throw new OdooApiError("Odoo response exceeded the 2 MB safety limit.", "RESPONSE_TOO_LARGE");
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    throw new OdooApiError("Odoo returned a non-JSON response.", "INVALID_RESPONSE", response.status);
  }
}

async function json2Call(
  connection: OdooConnection,
  apiKey: string,
  model: string,
  method: string,
  args: unknown[],
  kwargs: Record<string, unknown>,
): Promise<unknown> {
  const body: Record<string, unknown> = { ...kwargs };
  if (method === "search_read") body.domain = args[0] ?? [];
  if (method === "read") {
    body.ids = args[0] ?? [];
    body.fields = kwargs.fields ?? [];
    delete body.offset;
    delete body.limit;
  }
  if (method === "write") {
    body.ids = args[0] ?? [];
    body.vals = args[1] ?? {};
  }

  const response = await fetch(
    connection.base_url + "/json/2/" + encodeURIComponent(model) + "/" + encodeURIComponent(method),
    {
      method: "POST",
      headers: {
        Authorization: "bearer " + apiKey,
        "Content-Type": "application/json",
        "X-Odoo-Database": connection.database_name,
        "User-Agent": "Odoo-MCP-Gateway/2.0",
      },
      body: JSON.stringify(body),
      signal: timeoutSignal(),
      redirect: "error",
    },
  );
  const data = await readJson(response);
  if (!response.ok) {
    throw new OdooApiError(
      "Odoo JSON-2 request failed (HTTP " + response.status + "). Verify API access, model permissions and the connection.",
      "ODOO_HTTP_ERROR",
      response.status,
    );
  }
  return data;
}

async function legacyCall(
  connection: OdooConnection,
  apiKey: string,
  model: string,
  method: string,
  args: unknown[],
  kwargs: Record<string, unknown>,
): Promise<unknown> {
  const authResponse = await fetch(connection.base_url + "/web/session/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Odoo-MCP-Gateway/2.0" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "call",
      id: crypto.randomUUID(),
      params: { db: connection.database_name, login: connection.username, password: apiKey },
    }),
    signal: timeoutSignal(),
    redirect: "error",
  });
  const authData = await readJson(authResponse) as {
    result?: { uid?: number; session_id?: string };
    error?: { message?: string };
  };
  const session = authData?.result;
  if (
    !authResponse.ok ||
    !Number.isInteger(session?.uid) || Number(session?.uid) < 1 ||
    typeof session?.session_id !== "string" ||
    !/^[A-Za-z0-9_-]{16,256}$/.test(session.session_id)
  ) {
    throw new OdooApiError("Legacy Odoo authentication failed. Check the bot user, database and API key.", "ODOO_AUTH_FAILED", authResponse.status);
  }

  // Session material exists only for this request; it is never shared between
  // tenants, invocations or Worker isolates.
  const response = await fetch(connection.base_url + "/web/dataset/call_kw", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: "session_id=" + session.session_id,
      "User-Agent": "Odoo-MCP-Gateway/2.0",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "call",
      id: crypto.randomUUID(),
      params: { model, method, args, kwargs },
    }),
    signal: timeoutSignal(),
    redirect: "error",
  });
  const data = await readJson(response) as {
    result?: unknown;
    error?: { code?: number; message?: string; data?: { name?: string } };
  };
  if (!response.ok || data?.error) {
    const name = data?.error?.data?.name ?? "ODOO_RPC_ERROR";
    throw new OdooApiError(
      "Legacy Odoo request failed (HTTP " + response.status + "). Verify model permissions and the connection.",
      name,
      response.status,
    );
  }
  return data.result;
}

export async function callOdoo(
  connection: OdooConnection,
  apiKey: string,
  model: string,
  method: string,
  args: unknown[] = [],
  kwargs: Record<string, unknown> = {},
): Promise<unknown> {
  if (connection.status !== "active") throw new OdooApiError("Connection is not active.", "CONNECTION_DISABLED");
  if (!apiKey) throw new OdooApiError("Odoo credential is missing.", "CREDENTIAL_MISSING");
  if (connection.api_mode === "json2") {
    return json2Call(connection, apiKey, model, method, args, kwargs);
  }
  return legacyCall(connection, apiKey, model, method, args, kwargs);
}
