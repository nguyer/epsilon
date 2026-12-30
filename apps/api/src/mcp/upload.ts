import { get } from "node:https";
import { Readable } from "node:stream";
import { z } from "zod";
import type { UploadBackground } from "../modules/media.js";
import { RequestError } from "../modules/planning.js";
import { publicHttpsTarget } from "./clients.js";

export const uploadTool = "upload_background";
export const uploadInput = z.strictObject({
  // ChatGPT fileParams requires these four properties at the top level of file.
  file: z.object({
    download_url: z.string().min(1),
    file_id: z.string().min(1).max(512),
    mime_type: z.string().max(255).optional(),
    file_name: z.string().max(1024).optional(),
  }),
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "Display filename including extension. Defaults to the supplied filename.",
    ),
  folderId: z
    .uuid()
    .optional()
    .describe("Existing Media folder. Omit for the root."),
  confirmed: z
    .literal(true)
    .describe(
      "Only after the user authorizes adding this file to the shared Media library.",
    ),
});

function tooLarge() {
  return new RequestError(413, "File exceeds the upload size limit.");
}

// Pin each HTTPS hop to a validated public address. Never attach credentials
// from the MCP request or retain the client's temporary download URL.
export async function openFile(
  value: string,
  limit: number,
  library = false,
): Promise<Readable> {
  if (value.startsWith("data:")) {
    const match = library
      ? /^data:(?:application\/(?:pdf|zip|x-zip-compressed)|audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
          value,
        )
      : /^data:(?:image|video)\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
          value,
        );
    if (!match)
      throw new RequestError(
        400,
        library
          ? "Use a PDF, audio or ZIP attachment."
          : "Use a base64 image or video data URL.",
      );
    const data = Buffer.from(match[1], "base64");
    if (data.length > limit) throw tooLarge();
    return Readable.from([data]);
  }
  if (value.length > 16384) throw new RequestError(400, "File link too long.");
  const signal = AbortSignal.timeout(library ? 300000 : 60000);
  let url = new URL(value);
  for (let hop = 0; hop <= 3; hop++) {
    const target = await publicHttpsTarget(url);
    const response = await new Promise<import("node:http").IncomingMessage>(
      (resolve, reject) => {
        get(
          url,
          {
            signal,
            agent: false,
            family: target.family,
            lookup: (_host, _options, callback) =>
              callback(null, target.address, target.family),
            headers: {
              Accept: library
                ? "audio/*, application/pdf, application/zip, application/octet-stream"
                : "image/*, video/*, application/octet-stream",
              "Accept-Encoding": "identity",
            },
          },
          resolve,
        ).on("error", reject);
      },
    );
    // A connection can close while the upload creates its temporary file.
    response.on("error", () => {});
    if (response.statusCode === 200) {
      if (Number(response.headers["content-length"]) > limit) {
        response.destroy();
        throw tooLarge();
      }
      return response;
    }
    response.destroy();
    if (
      ![301, 302, 303, 307, 308].includes(response.statusCode ?? 0) ||
      !response.headers.location
    )
      break;
    url = new URL(response.headers.location, url);
  }
  throw new RequestError(
    400,
    "Could not download this file. Attach it again and retry.",
  );
}

export async function uploadFile(
  save: UploadBackground,
  input: z.infer<typeof uploadInput>,
) {
  const filename = input.name || input.file.file_name || "Slide background";
  try {
    const asset = await save(filename, input.folderId, (limit) =>
      openFile(input.file.download_url, limit),
    );
    return {
      backgroundMedia: { id: asset.id, kind: asset.kind },
      name: asset.name,
      folderId: asset.folderId,
      bytes: asset.bytes,
      mime: asset.mime,
    };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404)
      throw new RequestError(404, "Choose an existing Media folder.");
    if (status === 413)
      throw new RequestError(
        413,
        "File exceeds the upload limit or the available storage quota.",
      );
    if (status === 415 || status === 400)
      throw new RequestError(
        415,
        "Choose a valid PNG, JPEG, GIF, WebP, SVG, MOV, MP4 or WebM background.",
      );
    throw new RequestError(
      400,
      "Unable to import the background. Attach the file again or supply a downloadable public HTTPS file.",
    );
  }
}
