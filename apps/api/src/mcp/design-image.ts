import {
  createCanvas,
  GlobalFonts,
  loadImage,
  type SKRSContext2D,
} from "@napi-rs/canvas";
import { imageSize } from "image-size";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, isNull } from "drizzle-orm";
import { mediaAssets, type Database } from "@church/database";
import {
  fullSlideBox,
  slideWidth,
  slideHeight,
  slideTextBox,
  resolvedFontWeight,
  type SlideStyle,
  type SlideBox,
  type SlideMedia,
} from "@church/slides-model";
import { createMediaStorage } from "../storage.js";

const width = slideWidth,
  height = slideHeight;
let fonts: Promise<Set<string>> | undefined;
async function registerFonts() {
  const candidates = [
    process.env.WEB_DIR,
    fileURLToPath(new URL("../../admin/public/", import.meta.url)),
    fileURLToPath(new URL("../../../admin/public/", import.meta.url)),
  ];
  for (const root of candidates) {
    if (!root) continue;
    const dir = resolve(root, "assets/fonts/cmg-sans");
    const files = await readdir(dir).catch(() => []);
    const registered = new Set<string>();
    for (const file of files) {
      if (!file.endsWith(".woff2")) continue;
      const alias = file.slice(0, -6);
      if (GlobalFonts.registerFromPath(resolve(dir, file), alias))
        registered.add(alias);
    }
    if (registered.size) return registered;
  }
  return new Set<string>();
}
function face(
  style: SlideStyle,
  available: Set<string>,
  warnings: Set<string>,
) {
  const weight = resolvedFontWeight(style);
  const label = [
    "",
    "Thin",
    "ExtraLight",
    "Light",
    "Regular",
    "Medium",
    "SemiBold",
    "Bold",
    "ExtraBold",
    "Black",
  ][weight / 100];
  const special: Record<string, string> = {
    "cmg-mono-digits": "BoldMonoDigits",
    "cmg-rounded": "BoldRounded",
    "cmg-outline": "BoldOutline",
    "cmg-slab": "BoldSlab",
    "cmg-wide": "ExtraBoldWide",
    "cmg-wide-outline": "ExtraBoldWideOutline",
    "cmg-backslant": "BoldBackslant",
    "cmg-caps": label + "CAPS",
    "cmg-condensed": label + "Cn",
    "cmg-condensed-caps": label + "CnCAPS",
  };
  const requested = style.font === "cmg-sans" ? label : special[style.font];
  const base = "CMGSans-" + (requested ?? label);
  const exact = !style.italic
    ? base
    : base === "CMGSans-Regular"
      ? "CMGSans-Italic"
      : base + "Italic";
  if (!requested || !available.has(exact))
    warnings.add("A substitute font is shown.");
  return available.has(exact)
    ? exact
    : available.has(base)
      ? base
      : "CMGSans-Medium";
}

async function assetImage(db: Database, dir: string, ref: SlideMedia) {
  if (ref.kind === "pdf") throw new Error("PDF");
  const [asset] = await db
    .select()
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.id, ref.id),
        eq(mediaAssets.kind, ref.kind),
        isNull(mediaAssets.deletedAt),
      ),
    );
  if (!asset) throw new Error("Unavailable");
  let bytes: Buffer;
  if (ref.kind === "video") {
    bytes = await readFile(resolve(dir, "thumbnails", asset.id + ".jpg"));
  } else {
    const limit = 16 * 1024 * 1024;
    if (
      asset.bytes > limit ||
      !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
        asset.mime,
      )
    )
      throw new Error("Unsupported image");
    const stream = await createMediaStorage(dir).read(
      "projection/" + asset.id,
      undefined,
      AbortSignal.timeout(8000),
    );
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > limit) throw new Error("Image too large");
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  }
  const info = imageSize(bytes);
  if (
    !info.width ||
    !info.height ||
    info.width * info.height > 20000000 ||
    !["png", "jpg", "webp", "gif"].includes(info.type ?? "")
  )
    throw new Error("Unsupported dimensions");
  return loadImage(bytes);
}
function drawText(
  ctx: SKRSContext2D,
  style: SlideStyle,
  box: SlideBox,
  faceName: string,
  text: string,
  reference: string | undefined,
  warnings: Set<string>,
) {
  const font = (size: number) => {
    ctx.font = size + 'px "' + faceName + '"';
  };
  const lineHeight = style.lineHeight;
  const label = style.allCaps ? text.toUpperCase() : text;
  const measure = (str: string) => ctx.measureText(str).width;
  const linesAt = (size: number) => {
    font(size);
    const padding = style.textBackgroundOpacity ? size * 0.24 : 0;
    const rows: string[] = [];
    for (const raw of label.split("\n")) {
      if (
        style.shrinkWithoutWrapping ||
        reference ||
        measure(raw) + padding <= box.width
      ) {
        rows.push(raw);
        continue;
      }
      let row = "";
      for (const word of raw.split(/\s+/)) {
        const next = row ? row + " " + word : word;
        if (row && measure(next) + padding > box.width) {
          rows.push(row);
          row = word;
        } else row = next;
      }
      rows.push(row);
    }
    const lines = rows.map((value) => ({ value, size, w: measure(value) }));
    if (reference) {
      font(size * 0.62);
      lines.push({
        value: reference,
        size: size * 0.62,
        w: measure(reference),
      });
    }
    return lines;
  };
  const size = style.fontSize;
  let lines = linesAt(size);
  const fits = () =>
    lines.every(
      (l) =>
        l.w + (style.textBackgroundOpacity ? l.size * 0.24 : 0) <= box.width,
    ) && lines.reduce((n, l) => n + l.size * lineHeight, 0) <= box.height;
  if (!fits()) {
    // Bound synchronous text measurements even for long, many-line slides.
    let low = 8,
      high = size - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      lines = linesAt(mid);
      if (fits()) low = mid;
      else high = mid - 1;
    }
    lines = linesAt(low);
  }
  if (!fits()) warnings.add("Text exceeds its box.");
  const h = lines.reduce((n, l) => n + l.size * lineHeight, 0);
  let top =
    box.y +
    (box.height - h) *
      (style.verticalAlign === "top"
        ? 0
        : style.verticalAlign === "bottom"
          ? 1
          : 0.5);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  for (const line of lines) {
    font(line.size);
    const offset = line.size / 56;
    const pad = style.textBackgroundOpacity ? line.size * 0.12 : 0;
    const x = box.x + (style.align === "left" ? pad : (box.width - line.w) / 2);
    const middle = top + (line.size * lineHeight) / 2;
    top += line.size * lineHeight;
    if (!line.value.trim()) continue;
    ctx.save();
    if (pad) {
      ctx.globalAlpha = style.textBackgroundOpacity;
      ctx.fillStyle = style.textBackground;
      ctx.fillRect(
        x - pad,
        middle - line.size * 0.57,
        line.w + pad * 2,
        line.size * 1.14,
      );
      ctx.globalAlpha = 1;
    }
    if (style.dropShadow) {
      ctx.shadowColor = "rgba(0,0,0,.85)";
      ctx.shadowBlur = style.shadowBlur * offset;
      const angle = (style.shadowAngle * Math.PI) / 180;
      ctx.shadowOffsetX = Math.cos(angle) * style.shadowOffset * offset;
      ctx.shadowOffsetY = Math.sin(angle) * style.shadowOffset * offset;
    }
    ctx.textBaseline = "middle";
    if (style.textOutline) {
      ctx.strokeStyle = style.outlineColor;
      ctx.lineWidth = style.outlineWidth * offset;
      ctx.lineJoin = "round";
      ctx.strokeText(line.value, x, middle);
    }
    ctx.fillStyle = style.foreground;
    ctx.fillText(line.value, x, middle);
    ctx.restore();
  }
  ctx.restore();
}

export type DesignFrame = {
  style: SlideStyle;
  text: string;
  reference?: string;
  media?: SlideMedia;
  bounds?: SlideBox;
};
export async function designImage(
  db: Database,
  dir: string,
  frame: DesignFrame,
  includeMedia: boolean,
) {
  const { style, text, media, bounds, reference } = frame;
  const warnings = new Set<string>();
  const canvas = createCanvas(width, height),
    ctx = canvas.getContext("2d");
  ctx.fillStyle =
    style.backgroundMedia?.kind === "video" ? "#000000" : style.background;
  ctx.fillRect(0, 0, width, height);
  async function draw(ref: SlideMedia, box: SlideBox, cover: boolean) {
    if (!includeMedia) {
      warnings.add(
        "Media omitted. Enable media previews and Media access to include images and video stills.",
      );
      return;
    }
    try {
      const img = await assetImage(db, dir, ref);
      const ratio = (cover ? Math.max : Math.min)(
        box.width / img.width,
        box.height / img.height,
      );
      const w = img.width * ratio,
        h = img.height * ratio;
      ctx.drawImage(
        img,
        box.x + (box.width - w) / 2,
        box.y + (box.height - h) / 2,
        w,
        h,
      );
      if (ref.kind === "video") warnings.add("Video shown as a still frame.");
    } catch {
      warnings.add("Unavailable or unsupported " + ref.kind + " omitted.");
    }
  }
  if (style.backgroundMedia && media?.kind !== "video")
    await draw(style.backgroundMedia, fullSlideBox, true);
  if (media) await draw(media, bounds ?? fullSlideBox, false);
  if (text || reference) {
    const font = face(style, await (fonts ??= registerFonts()), warnings);
    drawText(
      ctx,
      style,
      (!media && bounds) || slideTextBox(style),
      font,
      text,
      reference,
      warnings,
    );
  }
  if (style.watermark)
    warnings.add(
      "Watermark visibility depends on live actions and is not simulated.",
    );
  return {
    data: (await canvas.encode("jpeg", 88)).toString("base64"),
    warnings: [...warnings],
  };
}
