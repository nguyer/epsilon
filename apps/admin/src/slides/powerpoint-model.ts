import { sectionLabel } from "./section-label";
import { t as tr } from "../i18n";
import type {
  Room,
  SlideStyle,
  SlideMedia,
  SlideBox,
} from "@church/slides-model";
export type PowerPointSlide = {
  title: string;
  text: string;
  reference?: string;
  bounds?: SlideBox;
  notes: string;
  style: SlideStyle;
  media?: SlideMedia;
};
export function powerPointSlides(room: Room): PowerPointSlide[] {
  return room.items.flatMap((item) =>
    item.slides.map((slide) => {
      const video =
        item.style.backgroundMedia?.kind === "video" ||
        slide.media?.kind === "video";
      return {
        title: item.title,
        text: slide.text,
        ...(slide.reference && { reference: slide.reference }),
        ...(slide.bounds && { bounds: slide.bounds }),
        notes: [
          item.title,
          item.kind === "song" ? sectionLabel(slide.section) : slide.section,
          slide.text,
          slide.reference,
        ]
          .filter(Boolean)
          .join("\n\n"),
        style: {
          ...item.style,
          ...(video ? { background: "#000000" } : {}),
          backgroundMedia: video ? undefined : item.style.backgroundMedia,
        },
        media: slide.media?.kind === "video" ? undefined : slide.media,
      };
    }),
  );
}
export function powerPointFilename(title: string) {
  const name =
    title
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .trim()
      .replace(/[. ]+$/, "")
      .slice(0, 120) || tr("Service");
  return `${name}.pptx`;
}
