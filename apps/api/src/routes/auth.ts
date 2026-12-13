import { Router, type Response } from "express";
import {
  convertDemoInputSchema,
  demoProvisionInputSchema,
  loginInputSchema,
  signupInputSchema,
  updateProfileInputSchema,
} from "@tendril/shared";
import type { AppConfig } from "../config.js";
import type { DbPool } from "../db/pool.js";
import { requireAuth, requireDemoSession, SESSION_COOKIE_NAME } from "../middleware/auth.js";
import { createAuthRateLimiter, createDemoRateLimiter } from "../middleware/security.js";
import { login, logout, signup, updateProfile } from "../services/authService.js";
import { convertDemoToPermanent, provisionDemo, resetDemo } from "../services/demoService.js";

export interface AuthRouterOptions {
  readonly authRateLimitMax?: number;
  readonly demoRateLimitMax?: number;
  readonly maxActiveDemos?: number;
}

function setSessionCookie(res: Response, token: string, config: AppConfig): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.nodeEnv === "production",
    path: "/",
    maxAge: config.sessionTtlHours * 60 * 60 * 1000,
  });
}

function clearSessionCookie(res: Response, config: AppConfig): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.nodeEnv === "production",
    path: "/",
  });
}

export function createAuthRouter(
  pool: DbPool,
  config: AppConfig,
  options: AuthRouterOptions = {},
): Router {
  const router = Router();
  const authLimiter = createAuthRateLimiter(options.authRateLimitMax);
  const demoLimiter = createDemoRateLimiter(options.demoRateLimitMax);

  router.post("/api/auth/signup", authLimiter, async (req, res, next) => {
    try {
      const input = signupInputSchema.parse(req.body);
      const { userProfile, sessionToken } = await signup(pool, input, config.sessionTtlHours);
      setSessionCookie(res, sessionToken, config);
      res.status(201).json({ user: userProfile });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/auth/login", authLimiter, async (req, res, next) => {
    try {
      const input = loginInputSchema.parse(req.body);
      const { userProfile, sessionToken } = await login(pool, input, config.sessionTtlHours);
      setSessionCookie(res, sessionToken, config);
      res.json({ user: userProfile });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/auth/logout", requireAuth, async (req, res, next) => {
    try {
      await logout(pool, req.auth!.tokenHash);
      clearSessionCookie(res, config);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({ user: req.auth!.user });
  });

  router.patch("/api/users/me", requireAuth, async (req, res, next) => {
    try {
      const input = updateProfileInputSchema.parse(req.body);
      const user = await updateProfile(pool, req.auth!.user.id, input);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/demo", demoLimiter, async (req, res, next) => {
    try {
      const input = demoProvisionInputSchema.parse(req.body ?? {});
      const { userProfile, sessionToken, reused } = await provisionDemo(
        pool,
        input.timezone,
        config.sessionTtlHours,
        req.auth?.user,
        options.maxActiveDemos,
      );
      if (sessionToken !== null) {
        setSessionCookie(res, sessionToken, config);
      }
      res.status(reused ? 200 : 201).json({ user: userProfile, reused });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/demo/reset", requireDemoSession, async (req, res, next) => {
    try {
      const user = await resetDemo(pool, req.auth!.user.id, req.auth!.user.timezone);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/demo/convert", requireDemoSession, async (req, res, next) => {
    try {
      const input = convertDemoInputSchema.parse(req.body);
      const { userProfile, sessionToken } = await convertDemoToPermanent(
        pool,
        req.auth!.user.id,
        input,
        config.sessionTtlHours,
      );
      setSessionCookie(res, sessionToken, config);
      res.json({ user: userProfile });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
