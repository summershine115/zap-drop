import { describe, expect, it } from "vitest";
import { isInteractiveFocusTarget } from "../utils/keyboard";

describe("isInteractiveFocusTarget", () => {
  it("recognizes native interactive form and action elements", () => {
    for (const tag of [
      "input",
      "textarea",
      "select",
      "button",
      "summary",
      "a",
    ]) {
      const element = document.createElement(tag);
      expect(isInteractiveFocusTarget(element)).toBe(true);
    }
  });

  it("recognizes ARIA interactive roles and nested children", () => {
    for (const role of ["switch", "checkbox", "button", "link"]) {
      const container = document.createElement("div");
      container.setAttribute("role", role);
      const child = document.createElement("span");
      container.appendChild(child);

      expect(isInteractiveFocusTarget(container)).toBe(true);
      expect(isInteractiveFocusTarget(child)).toBe(true);
    }
  });

  it("recognizes contenteditable elements unless explicitly false", () => {
    const editableEmpty = document.createElement("div");
    editableEmpty.setAttribute("contenteditable", "");
    expect(isInteractiveFocusTarget(editableEmpty)).toBe(true);

    const editableTrue = document.createElement("div");
    editableTrue.setAttribute("contenteditable", "true");
    expect(isInteractiveFocusTarget(editableTrue)).toBe(true);

    const editableFalse = document.createElement("div");
    editableFalse.setAttribute("contenteditable", "false");
    expect(isInteractiveFocusTarget(editableFalse)).toBe(false);
  });

  it("returns false for non-interactive elements and null targets", () => {
    const div = document.createElement("div");
    const span = document.createElement("span");
    div.appendChild(span);

    expect(isInteractiveFocusTarget(div)).toBe(false);
    expect(isInteractiveFocusTarget(span)).toBe(false);
    expect(isInteractiveFocusTarget(null)).toBe(false);
    expect(isInteractiveFocusTarget(window)).toBe(false);
  });
});
