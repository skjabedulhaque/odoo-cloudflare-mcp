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
  });

  it("accepts only flat, allowlisted Odoo domains", () => {
    expect(sanitizeDomain("crm.lead", [["name", "ilike", "Acme"]])).toHaveLength(1);
    expect(() => sanitizeDomain("crm.lead", [["password", "=", "x"]])).toThrow();
    expect(() => sanitizeDomain("crm.lead", ["|", ["name", "=", "a"]])).toThrow();
  });

  it("rejects unsafe Odoo endpoints", () => {
    expect(validateOdooBaseUrl("https://erp.example.com", "erp.example.com")).toBe("https://erp.example.com");
    expect(() => validateOdooBaseUrl("http://erp.example.com", "erp.example.com")).toThrow();
    expect(() => validateOdooBaseUrl("https://127.0.0.1", "127.0.0.1")).toThrow();
    expect(() => validateOdooBaseUrl("https://evil.example.com", "erp.example.com")).toThrow();
  });

  it("only allows explicitly approved update fields", () => {
    expect(validateWriteValues("res.partner", { name: "Acme" })).toEqual({ name: "Acme" });
    expect(() => validateWriteValues("res.partner", { is_company: true })).toThrow();
  });
});
