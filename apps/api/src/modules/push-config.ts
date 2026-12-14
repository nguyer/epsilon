import { createECDH } from "node:crypto";
import { z } from "zod";

const binaryKey = (size: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .refine((value) => Buffer.from(value, "base64url").length === size);

export function pushConfiguration() {
  const {
    WEB_PUSH_SUBJECT: subject,
    WEB_PUSH_PUBLIC_KEY: publicKey,
    WEB_PUSH_PRIVATE_KEY: privateKey,
  } = process.env;
  if (!subject && !publicKey && !privateKey) return null;
  if (
    !subject ||
    !publicKey ||
    !privateKey ||
    !/^mailto:[^\s@]+@[^\s@]+$/.test(subject) ||
    !binaryKey(65).safeParse(publicKey).success ||
    !binaryKey(32).safeParse(privateKey).success
  ) {
    throw new Error(
      "Set WEB_PUSH_SUBJECT (mailto:) and a valid WEB_PUSH_PUBLIC_KEY / WEB_PUSH_PRIVATE_KEY pair.",
    );
  }
  const pair = createECDH("prime256v1");
  pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
  if (pair.getPublicKey().toString("base64url") !== publicKey)
    throw new Error("WEB_PUSH_PUBLIC_KEY does not match WEB_PUSH_PRIVATE_KEY.");
  return { subject, publicKey, privateKey };
}

// A subscription is user input. Only send to known browser push providers.
export const pushEndpoint = z
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    const host = url.hostname;
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      (host === "fcm.googleapis.com" ||
        host === "updates.push.services.mozilla.com" ||
        host.endsWith(".push.apple.com") ||
        host.endsWith(".notify.windows.com"))
    );
  });

export const pushSubscriptionInput = z
  .object({
    endpoint: pushEndpoint,
    keys: z.object({
      p256dh: binaryKey(65).refine(
        (value) => Buffer.from(value, "base64url")[0] === 4,
      ),
      auth: binaryKey(16),
    }),
  })
  .strict();
