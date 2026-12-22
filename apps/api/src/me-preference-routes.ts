import {
  ImageCompressionPreferenceUpdateSchema,
  type ImageCompressionPreference,
} from "@edgeever/shared";
import { zValidator } from "@hono/zod-validator";
import type { Hono } from "hono";
import type { AppContext, AppEnv, Bindings } from "./api-context";
import { isDemoModeEnabled } from "./demo-mode";
import { isoNow } from "./entity-utils";
import { apiError, notFound } from "./http-errors";
import { requireUser } from "./request-auth";

type ImageCompressionRow = {
  image_compression_enabled: number | null;
};

const toImageCompressionPreference = (value: number | null): ImageCompressionPreference => ({
  imageCompressionEnabled: value === null ? null : value !== 0,
});

const requireAccountUserId = (c: AppContext, action: "read" | "update"): string | Response => {
  const denied = requireUser(c);
  if (denied) return denied;
  const actorId = c.get("auth").actorId;
  if (!actorId) {
    return apiError(
      c,
      "image_compression_unavailable",
      `This session cannot ${action} image compression settings`,
      403,
    );
  }
  return actorId;
};

export const registerMePreferenceRoutes = (
  app: Hono<AppEnv>,
  dependencies?: { isDemoMode?: (env: Bindings) => boolean },
) => {
  const checkDemoMode = dependencies?.isDemoMode ?? ((env: Bindings) => isDemoModeEnabled(env.EDGE_EVER_DEMO_MODE));

  app.get("/api/v1/me/image-compression", async (c) => {
    const actorId = requireAccountUserId(c, "read");
    if (actorId instanceof Response) return actorId;
    const row = await c.env.storage.db.prepare(
      `SELECT image_compression_enabled FROM users WHERE id = ?`
    ).bind(actorId).first<ImageCompressionRow>();
    if (!row) return notFound(c, "User not found");
    c.header("Cache-Control", "private, no-store");
    return c.json(toImageCompressionPreference(row.image_compression_enabled));
  });

  app.put(
    "/api/v1/me/image-compression",
    zValidator("json", ImageCompressionPreferenceUpdateSchema),
    async (c) => {
      const actorId = requireAccountUserId(c, "update");
      if (actorId instanceof Response) return actorId;
      if (checkDemoMode(c.env)) {
        return apiError(c, "demo_mode_restricted", "Image compression settings are local-only in demo mode", 403);
      }
      const { imageCompressionEnabled } = c.req.valid("json");
      await c.env.storage.db.prepare(
        `UPDATE users SET image_compression_enabled = ?, updated_at = ? WHERE id = ?`
      ).bind(imageCompressionEnabled ? 1 : 0, isoNow(), actorId).run();
      c.header("Cache-Control", "private, no-store");
      return c.json({ imageCompressionEnabled });
    },
  );
};