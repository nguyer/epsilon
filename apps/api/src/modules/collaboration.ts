import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { collaborationSigners, type Database } from "@church/database";
import { eq } from "drizzle-orm";

// Each installation has a dedicated signing identity shared by all API replicas.
// This credential authorizes ephemeral LAN updates only. Never accept it for API requests.
export async function collaborationSigner(db: Database) {
  const read = async () =>
    (
      await db
        .select()
        .from(collaborationSigners)
        .where(eq(collaborationSigners.id, "lan"))
    )[0]?.privateKey;
  let pem = await read();
  if (!pem) {
    const { privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    await db
      .insert(collaborationSigners)
      .values({
        id: "lan",
        privateKey: privateKey
          .export({ type: "pkcs8", format: "pem" })
          .toString(),
      })
      .onConflictDoNothing();
    pem = await read();
  }
  if (!pem) throw Error("Missing collaboration signer");
  return pem;
}

export function deviceCredential(
  pem: string,
  device: string,
  user: { userType: string; appAccess: string[] },
  now = Date.now(),
) {
  const has = (app: string) =>
    user.userType === "Admin" || user.appAccess.includes(app);
  const claims = JSON.stringify({
    device,
    expires: now + 14 * 86400000,
    songs: has("songs"),
    slides: has("slides"),
    plans: has("plans"),
  });
  return {
    issuer: createPublicKey(pem)
      .export({ type: "spki", format: "der" })
      .toString("base64"),
    claims,
    signature: sign("sha256", Buffer.from(claims), {
      key: pem,
      dsaEncoding: "ieee-p1363",
    }).toString("base64"),
  };
}
