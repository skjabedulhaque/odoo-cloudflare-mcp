import { describe, expect, it } from "vitest";
import {
  sanitizeDomain,
  sanitizeFields,
  validateModel,
  validateOdooBaseUrl,
  validateWriteValues,
} from "../src/lib/policy";

describe("gateway policy", () => {
  it("rejects models outside the approved catalogue", () => {
    expect(() => validateModel("ir.config_parameter")).toThrow();
  });

  it("limits searchable fields", () => {
    expect(sanitizeFields("res.partner", ["id", "name"])).toEqual(["id", "name"]);
    expect(() => sanitizeFields("res.partner", ["id", "password"])).toThrow();
    expect(() => sanitizeFields("res.partner", new Array(21).fill("name"))).toThrow();
  });

  it("accepts only flat, allowlisted Odoo domains", () => {
    expect(sanitizeDomain("crm.lead", [["name", "ilike", "Acme"]])).toHaveLength(1);
    expect(() => sanitizeDomain("crm.lead", [["password", "=", "x"]])).toThrow();
    expect(() => sanitizeDomain("crm.lead", ["|", ["name", "=", "a"]])).toThrow();
    expect(() => sanitizeDomain("crm.lead", [["name", "ilike", "x".repeat(501)]])).toThrow();
  });

  it("supports an explicitly allowlisted HTTPS reverse-proxy subpath", () => {
    expect(validateOdooBaseUrl("https://erp.example.com/odoo/", "erp.example.com"))
      .toBe("https://erp.example.com/odoo");
  });

  it("rejects unsafe Odoo endpoints and malformed allowlists", () => {
    expect(validateOdooBaseUrl("https://erp.example.com", "erp.example.com")).toBe("https://erp.example.com");
    expect(() => validateOdooBaseUrl("http://erp.example.com", "erp.example.com")).toThrow();
    expect(() => validateOdooBaseUrl("https://127.0.0.1", "127.0.0.1")).toThrow();
    expect(() => validateOdooBaseUrl("https://localhost", "localhost")).toThrow();
    expect(() => validateOdooBaseUrl("https://evil.example.com", "erp.example.com")).toThrow();
    expect(() => validateOdooBaseUrl("https://user:pass@erp.example.com", "erp.example.com")).toThrow();
    expect(() => validateOdooBaseUrl("https://erp.example.com:8443", "erp.example.com")).toThrow();
    expect(() => validateOdooBaseUrl("https://erp.example.com", "*.example.com")).toThrow();
  });

  it("only allows explicitly approved scalar update fields", () => {
    expect(validateWriteValues("res.partner", { name: "Acme" })).toEqual({ name: "Acme" });
    expect(() => validateWriteValues("res.partner", { is_company: true })).toThrow();
    expect(() => validateWriteValues("res.partner", { name: { nested: true } })).toThrow();
    expect(() => validateWriteValues("res.partner", {})).toThrow();
  });
});
