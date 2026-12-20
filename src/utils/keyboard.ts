const INTERACTIVE_TAGS = new Set([
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "BUTTON",
  "SUMMARY",
  "A",
]);

const INTERACTIVE_ROLES = new Set([
  "switch",
  "checkbox",
  "button",
  "link",
  "menuitem",
  "option",
  "radio",
  "tab",
]);

function isEditableElement(element: Element): boolean {
  const attr = element.getAttribute("contenteditable");
  if (attr !== null) {
    return attr.toLowerCase() !== "false";
  }
  return (element as HTMLElement).isContentEditable === true;
}

export function isInteractiveFocusTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object" || !("nodeType" in target)) {
    return false;
  }

  let current: Element | null =
    (target as Node).nodeType === 1
      ? (target as Element)
      : (target as Node).parentElement;

  while (current) {
    if (INTERACTIVE_TAGS.has(current.tagName)) {
      return true;
    }

    const role = current.getAttribute("role");
    if (role && INTERACTIVE_ROLES.has(role.toLowerCase())) {
      return true;
    }

    if (isEditableElement(current)) {
      return true;
    }

    current = current.parentElement;
  }

  return false;
}
