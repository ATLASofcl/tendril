import { createHash } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getUserToday, type ThemePreference, type UserProfile } from "@tendril/shared";
import type { DbPool } from "../db/pool.js";
import { AppError } from "./security.js";

export const SESSION_COOKIE_NAME = "tendril_sid";

export interface AuthContext {
  readonly user: UserProfile;
  readonly tokenHash: string;
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthContext;
  }
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

interface SessionUserRow {
  id: string;
  email: string | null;
  display_name: string;
  timezone: string;
  theme_preference: ThemePreference;
  is_demo: boolean;
  demo_expires_at: Date | null;
}

export function mapUserRowToProfile(row: SessionUserRow, now = new Date()): UserProfile {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    timezone: row.timezone,
    themePreference: row.theme_preference,
    isDemo: row.is_demo,
    demoExpiresAt: row.demo_expires_at ? row.demo_expires_at.toISOString() : null,
    userToday: getUserToday(now, row.timezone),
  };
}

export function attachAuth(pool: DbPool): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
      if (typeof rawToken !== "string" || rawToken.length === 0) {
        next();
        return;
      }

      const tokenHash = hashSessionToken(rawToken);
      const result = await pool.query<SessionUserRow>(
        `
          SELECT
            u.id,
            u.email,
            u.display_name,
            u.timezone,
            u.theme_preference,
            u.is_demo,
            u.demo_expires_at
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1
            AND s.expires_at > NOW()
            AND (u.is_demo = false OR u.demo_expires_at > NOW())
        `,
        [tokenHash],
      );

      const row = result.rows[0];
      if (row) {
        req.auth = {
          user: mapUserRowToProfile(row),
          tokenHash,
        };
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuth: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
    return;
  }
  next();
};

export const requireDemoSession: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  if (!req.auth) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
    return;
  }
  if (!req.auth.user.isDemo) {
    next(new AppError(403, "DEMO_SESSION_REQUIRED", "This action is only available in demo mode"));
    return;
  }
  next();
};
