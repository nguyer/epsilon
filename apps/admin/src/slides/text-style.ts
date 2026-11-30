import {
  resolvedFontWeight,
  defaultSlideFont,
  googleFontFamily,
  localSlideFont,
  type SlideStyle,
} from "@church/slides-model";
import type { CSSProperties } from "react";
import { webFontName } from "./presentation-font";
export function textAppearance(style: SlideStyle): CSSProperties {
  const color = style.textBackground ?? "#000000",
    opacity = style.textBackgroundOpacity ?? 0;
  const rgb = [1, 3, 5]
    .map((start) => parseInt(color.slice(start, start + 2), 16))
    .join(",");
  const angle = ((style.shadowAngle ?? 45) * Math.PI) / 180,
    offset = (style.shadowOffset ?? 4) / 56;
  const x = Number((Math.cos(angle) * offset).toFixed(5)),
    y = Number((Math.sin(angle) * offset).toFixed(5));
  const google = googleFontFamily(style.font);
  const fallback = localSlideFont(defaultSlideFont)!.family;
  const fontFamily = google
    ? JSON.stringify(webFontName(google)) + ", " + fallback
    : (localSlideFont(style.font)?.family ?? fallback);
  return {
    fontFamily,
    fontWeight: resolvedFontWeight(style),
    fontStyle: style.italic ? "italic" : "normal",
    textTransform: style.allCaps ? "uppercase" : "none",
    textShadow: style.dropShadow
      ? `${x}em ${y}em ${(style.shadowBlur ?? 4) / 56}em rgba(0,0,0,0.85)`
      : "none",
    WebkitTextStroke: style.textOutline
      ? `${(style.outlineWidth ?? 2) / 56}em ${style.outlineColor ?? "#000000"}`
      : undefined,
    paintOrder: "stroke fill",
    backgroundColor: `rgba(${rgb},${opacity})`,
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
    padding: opacity > 0 ? "0.02em 0.12em" : "0",
  };
}
