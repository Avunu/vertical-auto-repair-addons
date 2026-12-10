/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 */
import {describe, expect, it} from "vitest";
import {splitSearch} from "./PartDialogs";

describe("splitSearch", () => {
  it("takes a search with a digit as the part number", () => {
    expect(splitSearch(" 12-345 ")).toEqual({part_number: "12-345", name: ""});
  });
  it("takes words as the description", () => {
    expect(splitSearch("heater hose")).toEqual({part_number: "", name: "heater hose"});
  });
});
