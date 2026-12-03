import { isIP } from "node:net";
export function booleanSetting(name: string, fallback = false): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  if (value !== "true" && value !== "false")
    throw new Error(`${name} must be true or false`);
  return value === "true";
}
// Only explicit IP addresses/CIDRs. Never trust arbitrary forwarded headers.
export function trustedProxies(): false | string[] {
  const value = process.env.TRUSTED_PROXIES;
  if (!value) return false;
  const addresses = value.split(",").map((s) => s.trim());
  for (const address of addresses) {
    const [ip, prefix, extra] = address.split("/");
    const version = isIP(ip);
    if (
      !version ||
      extra !== undefined ||
      (prefix !== undefined &&
        (!/^\d+$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)))
    )
      throw new Error("TRUSTED_PROXIES must contain IP addresses or CIDRs");
  }
  return addresses;
}
