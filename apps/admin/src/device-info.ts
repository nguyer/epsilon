export type DeviceKind = "phone" | "tablet" | "desktop";
export function browserName(ua: string) {
  if (/Edg(?:e|A|iOS)?\//i.test(ua)) return "Edge";
  if (/SamsungBrowser\//i.test(ua)) return "Samsung Internet";
  if (/(?:OPR|OPiOS|Opera)\//i.test(ua)) return "Opera";
  if (/(?:Firefox|FxiOS)\//i.test(ua)) return "Firefox";
  if (/(?:Chrome|CriOS)\//i.test(ua)) return "Chrome";
  if (/Safari|AppleWebKit/i.test(ua)) return "Safari";
  return "Browser";
}
export function deviceKind(ua: string, touchPoints: number): DeviceKind {
  if (/iPad|Tablet/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1))
    return "tablet";
  if (/iPhone|iPod|Mobile/i.test(ua)) return "phone";
  return /Android/i.test(ua) ? "tablet" : "desktop";
}
