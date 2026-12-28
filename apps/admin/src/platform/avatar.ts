// Cache a small raster image for the toolbar and native account switcher, never an authenticated URL.
export async function profileThumbnail(version: string, signal: AbortSignal) {
  return photoThumbnail(
    "/api/auth/profile/photo?v=" + encodeURIComponent(version),
    signal,
  );
}
export async function photoThumbnail(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, priority: "low" });
  if (!response.ok) throw new Error("Photo unavailable");
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d")!;
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      128,
      128,
    );
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    bitmap.close();
  }
}
