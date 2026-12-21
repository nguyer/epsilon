import { z } from "zod";
import type { Database } from "@church/database";
import {
  defaultStyle,
  styleInput,
  themeOverridesInput,
} from "@church/slides-model";
import { loadPresentation } from "../modules/slides.js";
import { visibleServices } from "../modules/service-visibility.js";
import { themeCatalog } from "../modules/slide-themes.js";
import { RequestError } from "../modules/planning.js";
import { appearance, mergeStyle, pendingDesign } from "./slides.js";
import type { mcpViewer } from "./oauth.js";
import type { DesignFrame } from "./design-image.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

type Viewer = NonNullable<Awaited<ReturnType<typeof mcpViewer>>>;
const sample = z.string().trim().min(1).max(2000);
export const designInput = {
  source: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("concept"),
      text: sample,
      themeId: z.uuid().optional(),
      reference: z.string().max(250).optional(),
      style: appearance.optional(),
    }),
    z.strictObject({
      kind: z.literal("item"),
      serviceId: z.uuid(),
      itemId: z.uuid(),
      style: appearance.optional(),
    }),
    z.strictObject({
      kind: z.literal("preview"),
      previewId: z.uuid(),
      sampleText: sample.optional().describe("For a proposed theme only."),
    }),
  ]),
  slideNumber: z
    .number()
    .int()
    .positive()
    .default(1)
    .describe(
      "One-based slide number for a service item or pending slide edit.",
    ),
  title: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Short design name shown outside the slide."),
};
export const designTool = "render_slide_design";
export const designUri = "ui://epsilon/slide-design-v1.html";
const mimeType = "text/html;profile=mcp-app";
// Only the static shell is a resource. Private content is delivered directly
// to the instance which rendered this tool result, never via a public URL.
const html = `<!doctype html><html><head><meta charset="utf-8">
<style>
:root{color-scheme:light dark;font:14px/1.4 system-ui}body{margin:0}figure{margin:0}img{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:#111}figcaption{padding:10px 14px}small{display:block;opacity:.78}b{font-weight:600}
</style></head><body><figure hidden><img alt="Slide preview"><figcaption><b></b><small></small></figcaption></figure>
<script>
const send=payload=>parent.postMessage({jsonrpc:"2.0",...payload},"*");
function render(result){
 const info=result?.structuredContent;
 const bytes=result?.content?.find(block=>block.type==="image")?.data??result?._meta?.slideImage;
 if(!info||typeof bytes!=="string")return;
 const img=document.querySelector("img");
 img.alt=info.title;
 img.src="data:image/jpeg;base64,"+bytes;
 document.querySelector("b").textContent=info.title;
 document.querySelector("small").textContent=[info.caption,...(info.warnings??[])].join(" ");
 document.querySelector("figure").hidden=false;
}
function legacy(){render({structuredContent:window.openai?.toolOutput,_meta:window.openai?.toolResponseMetadata})}
addEventListener("openai:set_globals",legacy);
addEventListener("message",event=>{
 if(event.source!==parent||event.data?.jsonrpc!=="2.0")return;
 if(event.data.id===1&&event.data.result)send({method:"ui/notifications/initialized",params:{}});
 if(event.data.method==="ui/notifications/tool-result")render(event.data.params);
});
new ResizeObserver(()=>send({method:"ui/notifications/size-changed",params:{height:document.body.offsetHeight}})).observe(document.body);
send({id:1,method:"ui/initialize",params:{protocolVersion:"2026-01-26",appInfo:{name:"epsilon-slide-preview",version:"1.0.0"},appCapabilities:{}}});
legacy();
</script></body></html>`;
export function registerDesignView(server: McpServer) {
  server.registerResource(
    "Slide design preview",
    designUri,
    { mimeType },
    async () => ({
      contents: [
        {
          uri: designUri,
          mimeType,
          text: html,
          _meta: {
            ui: {
              prefersBorder: true,
              csp: { connectDomains: [], resourceDomains: [] },
            },
          },
        },
      ],
    }),
  );
}
export class DesignResult {
  constructor(
    readonly data: string,
    readonly info: {
      title: string;
      caption: string;
      warnings: string[];
      slideNumber: number;
      slideCount: number;
      previewId?: string;
    },
  ) {}
  response() {
    return {
      content: [
        { type: "image" as const, mimeType: "image/jpeg", data: this.data },
        { type: "text" as const, text: JSON.stringify(this.info) },
      ],
      structuredContent: this.info,
      _meta: { slideImage: this.data },
    };
  }
}

export async function renderDesign(
  db: Database,
  dir: string,
  viewer: Viewer,
  { source, slideNumber, title }: z.infer<z.ZodObject<typeof designInput>>,
) {
  let frame: DesignFrame;
  let count = 1;
  let caption = "Design concept · No changes saved";
  if (source.kind === "concept") {
    const theme = source.themeId
      ? (await themeCatalog(db)).themes.find((t) => t.id === source.themeId)
      : undefined;
    if (source.themeId && !theme)
      throw new RequestError(404, "Choose an available theme.");
    frame = {
      text: source.text,
      reference: source.reference,
      style: styleInput.parse(
        mergeStyle(
          theme?.style ?? defaultStyle,
          themeOverridesInput.parse(source.style ?? {}),
        ),
      ),
    };
  } else {
    const target =
      source.kind === "preview"
        ? await pendingDesign(db, viewer, source.previewId)
        : (
            await loadPresentation(
              db,
              source.serviceId,
              visibleServices(viewer),
            )
          ).items.find((item) => item.id === source.itemId);
    if (!target) throw new RequestError(404, "Service item unavailable.");
    if ("slides" in target) {
      count = target.slides.length;
      const slide = target.slides[slideNumber - 1];
      if (!slide)
        throw new RequestError(400, "Select an existing slide in the item.");
      const patch = source.kind === "item" ? source.style : undefined;
      frame = {
        ...slide,
        style: styleInput.parse(
          mergeStyle(target.style, themeOverridesInput.parse(patch ?? {})),
        ),
      };
      title ??= target.title;
      caption =
        "Slide " +
        slideNumber +
        " of " +
        count +
        " · " +
        (source.kind === "preview"
          ? "Proposed change"
          : patch
            ? "Design concept"
            : "Current design");
    } else {
      title ??= target.name;
      caption = "Proposed theme · Sample text";
      frame = {
        style: styleInput.parse(target.style),
        text:
          (source.kind === "preview" && source.sampleText) ||
          "Welcome\nSunday worship",
      };
    }
  }
  if (slideNumber > count) throw new RequestError(400, "Invalid slide number.");
  const { designImage } = await import("./design-image.js");
  const { data, warnings } = await designImage(
    db,
    dir,
    frame,
    viewer.permissions.includes("media") &&
      viewer.permissions.includes("mediaPreviews"),
  );
  return new DesignResult(data, {
    title: title ?? "Slide design",
    caption,
    warnings,
    slideNumber,
    slideCount: count,
    previewId: source.kind === "preview" ? source.previewId : undefined,
  });
}
