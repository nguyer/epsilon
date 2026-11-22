export type Appearance = "light" | "dark";
export const appearanceKey = "church.slides.appearance";
export function readAppearance(storage: Pick<Storage, "getItem">): Appearance {
  try {
    return storage.getItem(appearanceKey) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}
export function saveAppearance(
  storage: Pick<Storage, "setItem">,
  value: Appearance,
): boolean {
  try {
    storage.setItem(appearanceKey, value);
    return true;
  } catch {
    return false;
  }
}
