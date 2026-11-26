import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
const svgNamespace = "http://www.w3.org/2000/svg";
const fail = (message: string) =>
  Object.assign(new Error(message), { statusCode: 415 });
export function looksLikeSvg(bytes: Buffer) {
  return /^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?svg(?:\s|>)/i.test(
    bytes.toString("utf8").replace(/^\uFEFF/, ""),
  );
}
export const svgPolicy =
  "sandbox; default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
export const svgMaxBytes = 5 * 1024 * 1024;
export function prepareSvg(bytes: Buffer) {
  if (bytes.length > svgMaxBytes)
    throw fail("SVG files must be 5 MB or smaller.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw fail("Choose a UTF-8 SVG image.");
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text))
    throw fail("SVG document types and entity declarations are not supported.");
  try {
    const doc = new DOMParser({
        onError: () => {
          throw new Error("Invalid SVG");
        },
      }).parseFromString(text, "image/svg+xml"),
      root = doc.documentElement;
    if (!root || root.localName !== "svg" || root.namespaceURI !== svgNamespace)
      throw new Error("Not SVG");
    const blocked = new Set([
      "script",
      "foreignobject",
      "iframe",
      "object",
      "embed",
      "audio",
      "video",
      "animate",
      "animatetransform",
      "animatemotion",
      "set",
      "mpath",
      "discard",
    ]);
    const queue = [{ node: root, depth: 0 }];
    let count = 0;
    while (queue.length) {
      const { node, depth } = queue.pop()!;
      if (++count > 50000 || depth > 128) throw new Error("SVG too complex");
      for (let i = node.attributes.length - 1; i >= 0; i--) {
        const attribute = node.attributes.item(i)!;
        const name = (attribute.localName ?? attribute.name).toLowerCase(),
          value = attribute.value.trim();
        if (
          /^on/i.test(name) ||
          attribute.name === "xml:base" ||
          (name === "href" &&
            !value.startsWith("#") &&
            !/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(
              value,
            ))
        )
          node.removeAttributeNode(attribute);
      }
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 1) {
          const element = child as typeof root;
          if (
            element.namespaceURI !== svgNamespace ||
            blocked.has((element.localName ?? element.tagName).toLowerCase())
          )
            node.removeChild(child);
          else queue.push({ node: element, depth: depth + 1 });
        } else if (child.nodeType === 7 || child.nodeType === 10)
          node.removeChild(child);
      }
    }
    root.setAttribute("xmlns", svgNamespace);
    return Buffer.from(new XMLSerializer().serializeToString(root), "utf8");
  } catch {
    throw fail("Choose a valid SVG image with supported complexity.");
  }
}
