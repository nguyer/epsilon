import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";

type IceServer = { urls: string[]; username?: string; credential?: string };
function urls(value: string, turn: boolean) {
  const entries = [
    ...new Set(
      value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  const valid = entries.every((entry) => {
    const parts =
      /^(stun|turn|turns):(\[[\da-fA-F:]+\]|[\w.-]+)(?::(\d{1,5}))?(\?transport=(?:tcp|udp))?$/.exec(
        entry,
      );
    if (!parts) return false;
    const [, scheme, host, port, transport] = parts;
    return (
      (turn ? scheme !== "stun" : scheme === "stun" && !transport) &&
      !(scheme === "turns" && transport === "?transport=udp") &&
      (!port || (+port > 0 && +port <= 65535)) &&
      (host.startsWith("[")
        ? isIP(host.slice(1, -1)) === 6
        : host.length <= 253 &&
          host
            .split(".")
            .every((label) =>
              /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label),
            ))
    );
  });
  if (!valid || entries.length > 8)
    throw Error("Invalid Slides " + (turn ? "TURN" : "STUN") + " URLs");
  return entries;
}

// Issue independent time-limited coturn REST credentials only when pairing
// authenticated discovery clients. Never include the shared secret in SDP.
export function slidesIce(env: NodeJS.ProcessEnv = process.env) {
  const stun = urls(
    env.SLIDES_STUN_URLS ?? "stun:stun.cloudflare.com:3478",
    false,
  );
  const turn = urls(env.SLIDES_TURN_URLS ?? "", true);
  const secret = env.SLIDES_TURN_SECRET;
  if (turn.length && !secret?.trim())
    throw Error("Set SLIDES_TURN_SECRET with SLIDES_TURN_URLS");
  return (): IceServer[] => {
    const servers: IceServer[] = stun.length ? [{ urls: stun }] : [];
    if (turn.length && secret) {
      const username =
        Math.floor(Date.now() / 1000 + 12 * 3600) + ":" + randomUUID();
      const credential = createHmac("sha1", secret)
        .update(username)
        .digest("base64");
      servers.push({ urls: turn, username, credential });
    }
    return servers;
  };
}
