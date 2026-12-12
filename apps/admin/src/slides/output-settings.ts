import {
  defaultOutputs,
  defaultStyle,
  outputInput,
  themeAppearanceInput,
  type Room,
  type DeckItem,
  type SlideResources,
  type ThemeAppearance,
  type AudienceOutput,
  type OutputState,
  type SlideOutput,
} from "@church/slides-model";
export {
  defaultOutputs,
  type AudienceOutput,
  type ConfidenceOptions,
  type SlideOutput,
} from "@church/slides-model";
export function newOutput(kind: SlideOutput["kind"]): SlideOutput {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return outputInput.parse({ kind, id, name: "", muted: true });
}

export function outputLink(
  serviceId: string,
  output: SlideOutput,
  controlKey: string,
  theme?: ThemeAppearance,
) {
  const options = new URLSearchParams({
    output: JSON.stringify(output),
    controls: controlKey,
  });
  if (theme && output.kind === "audience" && output.themeId)
    options.set("theme", JSON.stringify({ id: output.themeId, style: theme }));
  return `/slides/services/${serviceId}/${output.kind}#${options}`;
}

export function outputFromLink(
  hash: string,
  stored: SlideOutput[] | undefined,
  kind: SlideOutput["kind"],
) {
  const value = new URLSearchParams(hash.slice(1)).get("output");
  if (value) {
    try {
      const result = outputInput.safeParse(JSON.parse(value));
      if (result.success && result.data.kind === kind) {
        const saved = stored?.find(
          ({ id, kind: type }) => id === result.data.id && type === kind,
        );
        return saved ?? result.data;
      }
    } catch {
      // Invalid link settings fall back to the matching standard output.
    }
  }
  return (stored ?? defaultOutputs).find(
    (output) => output.id === kind && output.kind === kind,
  );
}

export function popoutTheme(
  hash: string,
  output: AudienceOutput | undefined,
  themes: Room["outputThemes"],
) {
  if (!output?.themeId) return;
  if (themes) return themes[output.themeId];
  const value = new URLSearchParams(hash.slice(1)).get("theme");
  if (!value) return;
  try {
    const snapshot = JSON.parse(value);
    if (snapshot?.id === output.themeId)
      return themeAppearanceInput.safeParse(snapshot.style).data;
  } catch {
    // A copied link can still follow the item's theme without its snapshot.
  }
}

export function audienceFrame(
  frame: OutputState,
  output?: AudienceOutput,
  defaultTheme?: ThemeAppearance,
): OutputState {
  const overrides = frame.outputThemeOverrides;
  const theme =
    output && overrides && Object.hasOwn(overrides, output.id)
      ? overrides[output.id]
      : defaultTheme;
  const held =
    output &&
    frame.outputWatermarks &&
    Object.hasOwn(frame.outputWatermarks, output.id)
      ? frame.outputWatermarks[output.id]
      : undefined;
  if (!theme && !output?.chromaKey && !held) return frame;
  const watermark = theme
    ? theme.watermark && held?.watermark
    : (held ?? frame).watermark;
  const style = theme
    ? {
        ...theme,
        breaks: frame.style.breaks,
        linesPerSlide: frame.style.linesPerSlide,
      }
    : frame.style;
  return {
    ...frame,
    watermark,
    watermarkTransition:
      held?.watermarkTransition ??
      (theme
        ? {
            backgroundTransition: theme.backgroundTransition,
            backgroundTransitionMs: theme.backgroundTransitionMs,
          }
        : frame.watermarkTransition),
    style: {
      ...style,
      ...(output?.chromaKey
        ? {
            background: output.chromaKey,
            backgroundMedia:
              style.backgroundMedia?.kind === "image"
                ? style.backgroundMedia
                : undefined,
          }
        : {}),
    },
    ...(theme && frame.blackoutTransition
      ? {
          blackoutTransition: {
            contentTransition: theme.contentTransition,
            contentTransitionMs: theme.contentTransitionMs,
            backgroundTransition: theme.backgroundTransition,
            backgroundTransitionMs: theme.backgroundTransitionMs,
          },
        }
      : {}),
  };
}

export function outputThemeResources(
  outputs: Room["outputs"],
  themes: Room["outputThemes"],
  items: Pick<DeckItem, "outputThemeOverrides">[] = [],
  held?: OutputState["outputWatermarks"],
): SlideResources {
  return (outputs ?? []).flatMap((output) => {
    if (output.kind !== "audience") return [];
    const ids = new Set([
      output.themeId,
      ...items.map((item) => {
        const overrides = item.outputThemeOverrides;
        return overrides && Object.hasOwn(overrides, output.id)
          ? overrides[output.id]
          : undefined;
      }),
    ]);
    const activeWatermark =
      held && Object.hasOwn(held, output.id)
        ? held[output.id].watermark
        : undefined;
    const resources: SlideResources = [...ids].flatMap((id) => {
      const theme = id && themes?.[id];
      if (!theme) return [];
      return [
        {
          id: `${output.id}:${id}`,
          style: { ...theme, breaks: [] },
          media: [
            ...(theme.backgroundMedia &&
            (!output.chromaKey || theme.backgroundMedia.kind === "image")
              ? [theme.backgroundMedia]
              : []),
            ...(theme.watermark ? [theme.watermark.image] : []),
          ],
        },
      ];
    });
    if (activeWatermark)
      resources.push({
        id: `${output.id}:watermark`,
        style: defaultStyle,
        media: [activeWatermark.image],
      });
    return resources;
  });
}
