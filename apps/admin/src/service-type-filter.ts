export type TypeSelection = string[] | null;
export const noServiceType = "__none__";
export function readTypeSelection(value: string | null): TypeSelection {
  try {
    const data = JSON.parse(value ?? "null");
    return Array.isArray(data) &&
      data.length &&
      data.every(
        (id) =>
          typeof id === "string" &&
          (id === noServiceType || /^[0-9a-f-]{36}$/i.test(id)),
      )
      ? [...new Set(data)]
      : null;
  } catch {
    return null;
  }
}
export function matchesServiceType(
  service: { serviceTypeId?: string | null },
  selection: TypeSelection,
) {
  return (
    selection === null ||
    selection.includes(service.serviceTypeId ?? noServiceType)
  );
}
export function toggleServiceType(
  selection: TypeSelection,
  id: string,
): TypeSelection {
  const next = selection?.includes(id)
    ? selection.filter((value) => value !== id)
    : [...(selection ?? []), id];
  return next.length ? next : null;
}
