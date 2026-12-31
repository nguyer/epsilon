// A Bonjour name is only a discovery hint. Bind each device's proof to
// both fresh DTLS certificates and its role before consulting the trust list.
import type { DeviceKind } from "../device-info";
export type DeviceLabel = {
  name: string;
  kind?: DeviceKind;
  displayName?: string;
};
type StorageAdapter = Pick<Storage, "getItem" | "setItem">;
export type Remembered = DeviceLabel & {
  key: string;
  host?: string;
  charts?: true;
};
type Identity = { privateKey: JsonWebKey; key: string };
export type Proof = DeviceLabel & {
  key: string;
  signature: string;
  known: boolean;
  credential?: Credential;
  presence?: boolean;
  editor?: boolean;
};
const algorithm = { name: "ECDSA", namedCurve: "P-256" };
const signing = { name: "ECDSA", hash: "SHA-256" };
const encode = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function payload(binding: string, host: boolean, known: boolean) {
  return new TextEncoder().encode(
    JSON.stringify(["epsilon-slides", binding, host, known]),
  );
}
export async function verifyDevice(
  proof: Proof,
  binding: string,
  host: boolean,
) {
  if (
    typeof proof?.key !== "string" ||
    typeof proof.signature !== "string" ||
    typeof proof.known !== "boolean" ||
    typeof proof.name !== "string" ||
    proof.name.length > 48 ||
    (proof.displayName !== undefined &&
      (typeof proof.displayName !== "string" ||
        proof.displayName.length > 201)) ||
    (proof.kind !== undefined &&
      !["desktop", "phone", "tablet"].includes(proof.kind))
  )
    return false;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      decode(proof.key),
      algorithm,
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      signing,
      key,
      decode(proof.signature),
      payload(binding, host, proof.known),
    );
  } catch {
    return false;
  }
}

export class DeviceTrust {
  private prefix: string;
  private identity?: Promise<Identity>;
  constructor(
    private storage: StorageAdapter,
    userId: string,
    private name: string | (() => string),
    readonly displayName = "",
    readonly kind: DeviceKind = "desktop",
  ) {
    this.prefix = "epsilon.lan.v1." + userId + ".";
  }
  get device() {
    return (typeof this.name === "string" ? this.name : this.name()).slice(
      0,
      48,
    );
  }
  get host() {
    const key = this.prefix + "host";
    let id = this.storage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      this.storage.setItem(key, id);
    }
    return id;
  }
  get devices(): Remembered[] {
    try {
      const list = JSON.parse(
        this.storage.getItem(this.prefix + "devices") ?? "[]",
      );
      return Array.isArray(list)
        ? list
            .map((d) => {
              if (
                typeof d?.name === "string" &&
                !d.kind &&
                / [0-9A-F]{6}$/.test(d.name)
              ) {
                // Older builds appended three public-key bytes to the visible name.
                try {
                  const suffix = Array.from(decode(d.key).slice(1, 4), (n) =>
                    n.toString(16).padStart(2, "0"),
                  )
                    .join("")
                    .toUpperCase();
                  if (d.name.endsWith(" " + suffix))
                    return { ...d, name: d.name.slice(0, -7) };
                } catch {}
              }
              return d;
            })
            .filter(
              (d) => typeof d?.key === "string" && typeof d?.name === "string",
            )
        : [];
    } catch {
      return [];
    }
  }
  remember(device: Remembered) {
    const others = this.devices.filter((d) =>
      device.host ? d.host !== device.host : d.host || d.key !== device.key,
    );
    this.storage.setItem(
      this.prefix + "devices",
      JSON.stringify([device, ...others]),
    );
  }
  forget(device: Remembered) {
    this.storage.setItem(
      this.prefix + "devices",
      JSON.stringify(
        this.devices.filter(
          (d) => d.key !== device.key || d.host !== device.host,
        ),
      ),
    );
  }
  private async load() {
    const path = this.prefix + "identity";
    const stored = this.storage.getItem(path);
    if (stored) return JSON.parse(stored) as Identity;
    const keys = await crypto.subtle.generateKey(algorithm, true, [
      "sign",
      "verify",
    ]);
    const identity = {
      privateKey: await crypto.subtle.exportKey("jwk", keys.privateKey),
      key: encode(await crypto.subtle.exportKey("raw", keys.publicKey)),
    };
    const concurrent = this.storage.getItem(path);
    if (concurrent) return JSON.parse(concurrent) as Identity;
    this.storage.setItem(path, JSON.stringify(identity));
    return identity;
  }
  async refreshCredential(issue: (key: string) => Promise<Credential>) {
    const { key } = await (this.identity ??= this.load());
    const credential = await issue(key);
    this.storage.setItem(
      this.prefix + "credential",
      JSON.stringify(credential),
    );
  }
  private get credential(): Credential | undefined {
    try {
      return (
        JSON.parse(
          this.storage.getItem(this.prefix + "credential") || "null",
        ) ?? undefined
      );
    } catch {
      return undefined;
    }
  }
  async permissions(proof: Proof) {
    const issuer = this.credential?.issuer;
    const c = proof.credential;
    if (!issuer || !c || issuer !== c.issuer) return;
    try {
      const key = await crypto.subtle.importKey(
        "spki",
        decode(issuer),
        algorithm,
        false,
        ["verify"],
      );
      if (
        !(await crypto.subtle.verify(
          signing,
          key,
          decode(c.signature),
          new TextEncoder().encode(c.claims),
        ))
      )
        return;
      const claims = JSON.parse(c.claims);
      if (claims.device === proof.key && claims.expires > Date.now())
        return {
          expires: Number(claims.expires),
          plans: claims.plans === true,
          songs: claims.songs === true,
          slides: claims.slides === true,
        };
    } catch {
      return;
    }
  }
  async prove(binding: string, host: boolean, known: boolean): Promise<Proof> {
    const identity = await (this.identity ??= this.load());
    const key = await crypto.subtle.importKey(
      "jwk",
      identity.privateKey,
      algorithm,
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      signing,
      key,
      payload(binding, host, known),
    );
    return {
      key: identity.key,
      credential: this.credential,
      presence: true,
      editor: true,
      signature: encode(signature),
      name: this.device,
      displayName: this.displayName.slice(0, 201),
      kind: this.kind,
      known,
    };
  }
}

export type Credential = { issuer: string; claims: string; signature: string };
