import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callOdoo, OdooApiError } from "../src/lib/odoo";
import type { OdooConnection } from "../src/types";

const connection: OdooConnection = {
  id: "11111111-1111-4111-8111-111111111111",
  tenant_id: "workspace-a",
  label: "Mock ERP",
  base_url: "https://erp.example.test/odoo",
  database_name: "test_db",
  username: "gateway-bot@example.test",
  api_mode: "json2",
  credential_ciphertext: "not-used-by-this-adapter-test",
  status: "active",
  created_at: "2026-01-01T00:00:00.000Z",
  last_used_at: null,
};

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Odoo API adapter contract (mock Odoo)", () => {
  it("maps JSON-2 search_read arguments to named request fields", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 7, name: "Acme" }]));

    const result = await callOdoo(
      connection,
      "mock-api-key-123456789",
      "res.partner",
      "search_read",
      [[["name", "ilike", "Acme"]]],
      { fields: ["id", "name"], limit: 12, offset: 2, order: "name asc" },
    );

    expect(result).toEqual([{ id: 7, name: "Acme" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(input)).toBe("https://erp.example.test/odoo/json/2/res.partner/search_read");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toMatchObject({
      Authorization: "bearer mock-api-key-123456789",
      "Content-Type": "application/json",
      "X-Odoo-Database": "test_db",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      fields: ["id", "name"],
      limit: 12,
      offset: 2,
      order: "name asc",
      domain: [["name", "ilike", "Acme"]],
    });
  });

  it("maps JSON-2 writes to ids and vals", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(true));

    await callOdoo(
      connection,
      "mock-api-key-123456789",
      "res.partner",
      "write",
      [[7, 8], { name: "Acme Ltd" }],
      {},
    );

    const [input, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(input)).toBe("https://erp.example.test/odoo/json/2/res.partner/write");
    expect(JSON.parse(String(init.body))).toEqual({
      ids: [7, 8],
      vals: { name: "Acme Ltd" },
    });
  });

  it("keeps JSON-2 HTTP errors generic and does not expose the remote body", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "private upstream detail" }, 401));

    await expect(
      callOdoo(connection, "bad-api-key-123456", "res.partner", "search_read", [[]], { fields: ["id"] }),
    ).rejects.toMatchObject({
      name: "OdooApiError",
      code: "ODOO_HTTP_ERROR",
      status: 401,
      message: expect.not.stringContaining("private upstream detail"),
    });
  });

  it("creates a fresh legacy JSON-RPC session for every operation", async () => {
    const legacyConnection: OdooConnection = { ...connection, api_mode: "legacy-jsonrpc" };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ result: { uid: 4, session_id: "session_A_123456789012345" } }))
      .mockResolvedValueOnce(jsonResponse({ result: [{ id: 7, name: "First" }] }))
      .mockResolvedValueOnce(jsonResponse({ result: { uid: 4, session_id: "session_B_123456789012345" } }))
      .mockResolvedValueOnce(jsonResponse({ result: [{ id: 8, name: "Second" }] }));

    await callOdoo(legacyConnection, "legacy-api-key-123456", "res.partner", "read", [[7]], { fields: ["name"] });
    await callOdoo(legacyConnection, "legacy-api-key-123456", "res.partner", "read", [[8]], { fields: ["name"] });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const firstAuth = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    const firstCall = fetchMock.mock.calls[1] as [RequestInfo | URL, RequestInit];
    const secondAuth = fetchMock.mock.calls[2] as [RequestInfo | URL, RequestInit];
    const secondCall = fetchMock.mock.calls[3] as [RequestInfo | URL, RequestInit];

    expect(String(firstAuth[0])).toContain("/web/session/authenticate");
    expect(String(secondAuth[0])).toContain("/web/session/authenticate");
    expect((firstCall[1].headers as Record<string, string>).Cookie).toBe("session_id=session_A_123456789012345");
    expect((secondCall[1].headers as Record<string, string>).Cookie).toBe("session_id=session_B_123456789012345");
    expect(firstCall[1].redirect).toBe("error");
    expect(secondCall[1].redirect).toBe("error");
  });

  it("rejects a malformed session identifier instead of putting it in a Cookie header", async () => {
    const legacyConnection: OdooConnection = { ...connection, api_mode: "legacy-jsonrpc" };
    fetchMock.mockResolvedValueOnce(jsonResponse({
      result: { uid: 4, session_id: "bad;\r\nX-Injected: yes" },
    }));

    await expect(
      callOdoo(legacyConnection, "legacy-api-key-123456", "res.partner", "read", [[7]], { fields: ["name"] }),
    ).rejects.toBeInstanceOf(OdooApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects inactive connections before making any network request", async () => {
    await expect(
      callOdoo({ ...connection, status: "revoked" }, "mock-api-key-123456", "res.partner", "read", [[7]], {}),
    ).rejects.toMatchObject({ code: "CONNECTION_DISABLED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
