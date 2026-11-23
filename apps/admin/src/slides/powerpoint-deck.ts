import { t as tr } from "../i18n";
import PptxGenJS from "pptxgenjs";
import { resolvedFontWeight, slideFonts } from "@church/slides-model";
import type { PowerPointSlide } from "./powerpoint-model";
export type PowerPointImage = { data: string; width: number; height: number };
export type PowerPointTextLayout = {
  fontSize: number;
  x: number;
  y: number;
  width: number;
  height: number;
  backgrounds?: { x: number; y: number; width: number; height: number }[];
};
const W = 13.333333,
  H = 7.5,
  dpi = 96;
const hex = (value: string) => value.replace(/^#/, "");
export function powerPointDeck(title: string) {
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.author = "εpsilon";
  deck.subject = title;
  deck.title = title;
  deck.company = "εpsilon";
  return {
    add(
      spec: PowerPointSlide,
      images: { background?: PowerPointImage; content?: PowerPointImage } = {},
      layout?: PowerPointTextLayout,
    ) {
      const slide = deck.addSlide(),
        style = spec.style;
      slide.background = { color: hex(style.background) };
      for (const [image, cover] of [
        [images.background, true],
        [images.content, false],
      ] as const) {
        if (!image) continue;
        const scale = cover
          ? Math.max(W / image.width, H / image.height)
          : Math.min(W / image.width, H / image.height);
        const w = image.width * scale,
          h = image.height * scale;
        slide.addImage({
          data: image.data,
          x: (W - w) / 2,
          y: (H - h) / 2,
          w,
          h,
        });
      }
      if (spec.text.trim()) {
        const metrics = layout ?? {
          fontSize: style.fontSize,
          x: 1280 * 0.08,
          y: 720 * 0.08,
          width: 1280 * 0.84,
          height: 720 * 0.84,
        };
        const opacity = style.textBackgroundOpacity ?? 0;
        if (opacity > 0)
          for (const box of metrics.backgrounds ?? [metrics]) {
            slide.addShape(deck.ShapeType.rect, {
              x: box.x / dpi,
              y: box.y / dpi,
              w: box.width / dpi,
              h: box.height / dpi,
              fill: {
                color: hex(style.textBackground ?? "#000000"),
                transparency: (1 - opacity) * 100,
              },
              line: { transparency: 100 },
            });
          }
        const weight = resolvedFontWeight(style);
        const barlowWeight: Record<number, string> = {
          100: "Thin",
          200: "ExtraLight",
          300: "Light",
          500: "Medium",
          600: "SemiBold",
          800: "ExtraBold",
          900: "Black",
        };
        const fontFace =
          style.font === "barlow"
            ? `Barlow${barlowWeight[weight] ? ` ${barlowWeight[weight]}` : ""}`
            : style.font === "monospace"
              ? "Courier New"
              : slideFonts[style.font].label;
        const fontSize = metrics.fontSize * 0.75;
        slide.addText(
          style.allCaps ? spec.text.toLocaleUpperCase() : spec.text,
          {
            x: metrics.x / dpi,
            y: metrics.y / dpi,
            w: metrics.width / dpi,
            h: metrics.height / dpi,
            fontFace,
            fontSize,
            bold: style.font === "barlow" ? weight === 700 : weight >= 600,
            italic: style.italic,
            color: hex(style.foreground),
            align: style.align,
            valign: layout ? "top" : "middle",
            margin: 0,
            lineSpacing: fontSize * (style.lineHeight ?? 1.25),
            paraSpaceAfter: 0,
            paraSpaceBefore: 0,
            fit: "shrink",
            ...(style.textOutline
              ? {
                  outline: {
                    color: hex(style.outlineColor ?? "#000000"),
                    size: (fontSize * (style.outlineWidth ?? 2)) / 56,
                  },
                }
              : {}),
            ...(style.dropShadow
              ? {
                  shadow: {
                    type: "outer" as const,
                    color: "000000",
                    opacity: 0.85,
                    angle: (style.shadowAngle ?? 45) % 360,
                    offset: (fontSize * (style.shadowOffset ?? 4)) / 56,
                    blur: (fontSize * (style.shadowBlur ?? 4)) / 56,
                  },
                }
              : {}),
            objectName: tr("Slide text"),
          },
        );
      }
      slide.addNotes(spec.notes);
    },
    async blob() {
      return (await deck.write({
        outputType: "blob",
        compression: true,
      })) as Blob;
    },
  };
}
