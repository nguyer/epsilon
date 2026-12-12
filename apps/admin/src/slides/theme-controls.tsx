import { t as tr } from "../i18n";
import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import type { ThemeOverrides } from "@church/slides-model";
import { NumericSlider } from "./NumericSlider";
const fields: Record<string, keyof ThemeOverrides> = {
  Font: "font",
  "Font weight": "fontWeight",
  "Text size": "fontSize",
  "Line height": "lineHeight",
  "Max lines per slide": "linesPerSlide",
  "Content transition": "contentTransition",
  "Content transition time": "contentTransitionMs",
  "Background transition": "backgroundTransition",
  "Background transition time": "backgroundTransitionMs",
  "Shrink text without wrapping": "shrinkWithoutWrapping",
  Alignment: "align",
  "Vertical alignment": "verticalAlign",
  "Horizontal margin": "textMarginHorizontal",
  "Vertical margin": "textMarginVertical",
  "Text color": "foreground",
  "Drop shadow": "dropShadow",
  "Shadow angle": "shadowAngle",
  "Shadow offset": "shadowOffset",
  "Shadow blur": "shadowBlur",
  "Text outline": "textOutline",
  "Outline color": "outlineColor",
  "Outline width": "outlineWidth",
  "Text background color": "textBackground",
  "Text background opacity": "textBackgroundOpacity",
  Background: "backgroundMedia",
  "Background color": "background",
  Watermark: "watermark",
  Bold: "fontWeight",
  Italic: "italic",
  "All caps": "allCaps",
};
export const themeFieldLabel = (key: string) =>
  tr(Object.keys(fields).find((label) => fields[label] === key) ?? key);
export function markThemeControls(
  node: ReactNode,
  overrides: ThemeOverrides | undefined,
  reset: (key: string) => void,
): ReactNode {
  if (!overrides) return node;
  return Children.map(node, (child) => {
    if (!isValidElement<Record<string, any>>(child)) return child;
    const props = child.props,
      label =
        child.type === NumericSlider
          ? props.label
          : child.type === "label"
            ? Children.toArray(props.children)
                .filter((value) => typeof value === "string")
                .join("")
                .trim()
            : props["aria-label"];
    const key =
        fields[Object.keys(fields).find((key) => tr(key) === label) ?? label],
      overridden = key && Object.prototype.hasOwnProperty.call(overrides, key);
    if (child.type === NumericSlider && overridden)
      return cloneElement(child, { reset: () => reset(key) });
    const children = props.children
      ? markThemeControls(props.children, overrides, reset)
      : props.children;
    if (child.type === "label" && overridden)
      return cloneElement(child, {
        "data-theme-override": true,
        children: (
          <>
            {children}
            <span className="theme-field-status">
              {tr("Item override")}{" "}
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  reset(key);
                }}
                aria-label={tr("Reset {v0} to theme", { v0: label })}
              >
                {tr("Reset")}
              </button>
            </span>
          </>
        ),
      });
    return cloneElement(child, {
      ...(overridden ? { "data-theme-override": true } : {}),
      ...(props.children ? { children } : {}),
    });
  });
}
