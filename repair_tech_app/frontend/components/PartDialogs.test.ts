/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 */
import {describe, expect, it} from "vitest";
import {isRetailBarcode, splitSearch} from "./PartDialogs";

describe("splitSearch", () => {
  it("takes a search with a digit as the part number", () => {
    expect(splitSearch(" 12-345 ")).toEqual({
      barcode: "",
      part_number: "12-345",
      name: "",
    });
  });
  it("takes words as the description", () => {
    expect(splitSearch("heater hose")).toEqual({
      barcode: "",
      part_number: "",
      name: "heater hose",
    });
  });
});

describe("isRetailBarcode", () => {
  it("knows a UPC, an EAN-13 and an EAN-8 by their check digit", () => {
    expect(isRetailBarcode("036000291452")).toBe(true);
    expect(isRetailBarcode("4006381333931")).toBe(true);
    expect(isRetailBarcode("96385074")).toBe(true);
  });
  it("leaves part numbers alone", () => {
    expect(isRetailBarcode("036000291453")).toBe(false);
    expect(isRetailBarcode("51515")).toBe(false);
    expect(isRetailBarcode("BP-100")).toBe(false);
  });
});

describe("splitSearch with a scanned barcode", () => {
  it("takes a retail barcode as the barcode", () => {
    expect(splitSearch("036000291452")).toEqual({
      barcode: "036000291452",
      part_number: "",
      name: "",
    });
  });
});
