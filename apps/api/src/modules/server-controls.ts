import { getServerLocation, serverLocationInput } from "./server-location.js";
import { serviceArchivingInput } from "@church/planning-model";
import {
  archiveOldServices,
  getServiceArchiving,
} from "./service-archiving.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  slideOperators,
  systemSettings,
  type Database,
} from "@church/database";
import { eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { peopleAuth } from "./people.js";
import { looksLikeSvg, prepareSvg, svgPolicy, svgMaxBytes } from "./svg.js";

const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

const churchNameInput = z.string().trim().max(120);
export async function initializeChurchName(
  db: Database,
  initial: string | undefined,
) {
  if (!initial?.trim()) return;
  const churchName = churchNameInput.parse(initial);
  // NULL means never configured. An explicitly cleared name stays empty on restart.
  await db
    .insert(systemSettings)
    .values({ id: "church", churchName })
    .onConflictDoUpdate({
      target: systemSettings.id,
      set: { churchName },
      setWhere: isNull(systemSettings.churchName),
    });
}

export function serverControls(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const admin = async (req: FastifyRequest) => {
    if ((await auth.operator(req)).userType !== "Admin")
      throw fail(403, "Only Admins can manage people and system settings.");
  };
  const system = eq(systemSettings.id, "church");
  async function saveSettings(
    values: Partial<typeof systemSettings.$inferInsert>,
  ) {
    await db
      .insert(systemSettings)
      .values({ ...values, id: "church" })
      .onConflictDoUpdate({ target: systemSettings.id, set: values });
  }
  app.put("/api/settings/church-name", async (req) => {
    await admin(req);
    const settings = z
      .object({ churchName: churchNameInput })
      .strict()
      .parse(req.body);
    await saveSettings(settings);
    return settings;
  });
  app.get("/api/settings/location", async (req) => {
    await admin(req);
    return getServerLocation(db);
  });
  app.put("/api/settings/location", async (req) => {
    await admin(req);
    const settings = serverLocationInput.parse(req.body);
    await saveSettings(settings);
    return settings;
  });

  app.get("/api/settings/service-archiving", async (req) => {
    await admin(req);
    return getServiceArchiving(db);
  });
  app.put("/api/settings/service-archiving", async (req) => {
    await admin(req);
    const settings = serviceArchivingInput.parse(req.body);
    await saveSettings(settings);
    return settings;
  });
  app.post("/api/settings/service-archiving/apply", async (req) => {
    await admin(req);
    return { archived: await archiveOldServices(db, { manual: true }) };
  });

  async function serviceVisibility() {
    return (
      (
        await db
          .select({ allowAllServices: systemSettings.allowAllServices })
          .from(systemSettings)
          .where(system)
      )[0] ?? { allowAllServices: false }
    );
  }
  app.get("/api/settings/service-visibility", async (req) => {
    await admin(req);
    return serviceVisibility();
  });
  app.put("/api/settings/service-visibility", async (req) => {
    await admin(req);
    const data = z
      .object({ allowAllServices: z.boolean() })
      .strict()
      .parse(req.body);
    await saveSettings(data);
    return data;
  });
  app.get("/api/auth/service-visibility", async (req) => {
    const u = await auth.operator(req);
    const { allowAllServices } = await serviceVisibility();
    const [row] = await db
      .select({ showAllServices: slideOperators.showAllServices })
      .from(slideOperators)
      .where(eq(slideOperators.id, u.id));
    return {
      allowAllServices: u.userType === "User" && allowAllServices,
      showAllServices: !!row?.showAllServices,
    };
  });
  app.put("/api/auth/service-visibility", async (req) => {
    const u = await auth.operator(req);
    if (u.userType !== "User" || !(await serviceVisibility()).allowAllServices)
      throw fail(403, "Showing all services is unavailable for this account.");
    const data = z
      .object({ showAllServices: z.boolean() })
      .strict()
      .parse(req.body);
    await db
      .update(slideOperators)
      .set(data)
      .where(eq(slideOperators.id, u.id));
    return data;
  });

  const darkLogo = (req: FastifyRequest) =>
    z.object({ theme: z.enum(["light", "dark"]).optional() }).parse(req.query)
      .theme === "dark";
  app.get("/api/settings/branding", async (req) => {
    await admin(req);
    const [row] = await db
      .select({ id: systemSettings.id })
      .from(systemSettings)
      .where(
        isNotNull(
          darkLogo(req)
            ? systemSettings.darkLoginLogoMime
            : systemSettings.loginLogoMime,
        ),
      );
    return { hasLogo: !!row };
  });
  app.get("/api/auth/logo", async (req, reply) => {
    const dark = darkLogo(req);
    const [row] = await db
      .select({
        bytes: dark ? systemSettings.darkLoginLogo : systemSettings.loginLogo,
        mime: dark
          ? systemSettings.darkLoginLogoMime
          : systemSettings.loginLogoMime,
      })
      .from(systemSettings)
      .where(system);
    if (!row?.bytes || !row.mime) throw fail(404, "Login logo not found.");
    return reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", svgPolicy)
      .type(row.mime)
      .send(row.bytes);
  });
  app.put("/api/settings/branding", async (req) => {
    await admin(req);
    const file = await req.file({
      limits: { fileSize: svgMaxBytes, files: 1, fields: 0 },
    });
    if (!file) throw fail(400, "Choose an image for the login logo.");
    let bytes = await file.toBuffer().catch((error) => {
      if (error.code === "FST_REQ_FILE_TOO_LARGE")
        throw fail(413, "The login logo must be 5 MB or smaller.");
      throw error;
    });
    if (file.file.truncated)
      throw fail(413, "The login logo must be 5 MB or smaller.");
    let mime: string;
    if (file.mimetype === "image/svg+xml" || looksLikeSvg(bytes)) {
      bytes = prepareSvg(bytes);
      mime = "image/svg+xml";
    } else if (
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      mime = "image/png";
    } else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
      mime = "image/jpeg";
    } else if (
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
    ) {
      mime = "image/webp";
    } else if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))) {
      mime = "image/gif";
    } else throw fail(415, "Choose a PNG, JPEG, WebP, GIF or SVG logo.");
    await saveSettings(
      darkLogo(req)
        ? { darkLoginLogo: bytes, darkLoginLogoMime: mime }
        : { loginLogo: bytes, loginLogoMime: mime },
    );
    return { hasLogo: true };
  });
  app.delete("/api/settings/branding", async (req) => {
    await admin(req);
    await saveSettings(
      darkLogo(req)
        ? { darkLoginLogo: null, darkLoginLogoMime: null }
        : { loginLogo: null, loginLogoMime: null },
    );
    return { hasLogo: false };
  });
}
