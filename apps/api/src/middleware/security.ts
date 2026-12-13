import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z, ZodError } from "zod";
import type { ApiError } from "@tendril/shared";

export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

export function parseUuidParam(raw: unknown): string {
  const result = z.uuid().safeParse(raw);
  if (!result.success) {
    throw new AppError(400, "INVALID_ID", "Expected a valid UUID identifier");
  }
  return result.data;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function extractOrigin(headerValue: string | undefined): string | null {
  if (!headerValue) {
    return null;
  }
  try {
    return new URL(headerValue).origin;
  } catch {
    return null;
  }
}

/**
 * Verifies Origin (and Referer in production) on state-changing HTTP methods
 * so cross-site forms or pages cannot submit authenticated mutations.
 */
export function originCsrfGuard(
  allowedOrigins: readonly string[],
  requireInProduction: boolean,
): RequestHandler {
  const allowed = new Set(allowedOrigins);

  return (req: Request, _res: Response, next: NextFunction) => {
    if (!MUTATING_METHODS.has(req.method)) {
      next();
      return;
    }

    const originHeader = req.get("origin");
    if (originHeader !== undefined) {
      const origin = extractOrigin(originHeader);
      if (origin === null || !allowed.has(origin)) {
        next(new AppError(403, "CSRF_ORIGIN_REJECTED", "Cross-origin request rejected"));
        return;
      }
      next();
      return;
    }

    if (requireInProduction) {
      const refererOrigin = extractOrigin(req.get("referer"));
      if (refererOrigin === null || !allowed.has(refererOrigin)) {
        next(new AppError(403, "CSRF_ORIGIN_REQUIRED", "Missing valid request origin"));
        return;
      }
    }

    next();
  };
}

export function createAuthRateLimiter(maxPer15Min = 20): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: maxPer15Min,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      const body: ApiError = {
        error: "Too many authentication attempts. Please try again later.",
        code: "RATE_LIMITED",
        requestId: String(req.id ?? ""),
      };
      res.status(429).json(body);
    },
  });
}

export function createDemoRateLimiter(maxPerHour = 10): RequestHandler {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: maxPerHour,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // Reusing an existing valid demo cookie does not provision a new account.
    skip: (req) => req.auth?.user.isDemo === true,
    handler: (req, res) => {
      req.log?.warn({ route: req.path }, "rate_limit.hit");
      const body: ApiError = {
        error: "Live demo rate limit reached for this network. Please try again later.",
        code: "DEMO_RATE_LIMITED",
        requestId: String(req.id ?? ""),
      };
      res.status(429).json(body);
    },
  });
}

function isPgUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "23505";
}

export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
) => {
  const requestId = req.id ? String(req.id) : undefined;

  if (err instanceof AppError) {
    const body: ApiError = {
      error: err.message,
      code: err.code,
      ...(requestId !== undefined ? { requestId } : {}),
    };
    res.status(err.status).json(body);
    return;
  }

  if (err instanceof ZodError) {
    const firstMessage = err.issues[0]?.message ?? "Invalid request payload";
    const body: ApiError = {
      error: firstMessage,
      code: "VALIDATION_ERROR",
      ...(requestId !== undefined ? { requestId } : {}),
    };
    res.status(400).json(body);
    return;
  }

  if (isPgUniqueViolation(err)) {
    const body: ApiError = {
      error: "A record with this identifier already exists",
      code: "CONFLICT",
      ...(requestId !== undefined ? { requestId } : {}),
    };
    res.status(409).json(body);
    return;
  }

  req.log?.error({ err }, "Unhandled server error");
  const body: ApiError = {
    error: "Internal server error",
    code: "INTERNAL_ERROR",
    ...(requestId !== undefined ? { requestId } : {}),
  };
  res.status(500).json(body);
};
