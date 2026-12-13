import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Request, RequestHandler } from "express";
import pino from "pino";
import { pinoHttp } from "pino-http";

export function createLogger(nodeEnv: "development" | "test" | "production"): pino.Logger {
  return pino({
    level: nodeEnv === "test" ? "silent" : "info",
    redact: {
      paths: [
        "req.headers.cookie",
        "req.headers.authorization",
        "req.body.password",
        "res.headers['set-cookie']",
      ],
      remove: true,
    },
  });
}

export function createHttpLogger(logger: pino.Logger): RequestHandler {
  const middleware = pinoHttp<IncomingMessage, ServerResponse>({
    logger,
    genReqId: (_req, res) => {
      const requestId = randomUUID();
      res.setHeader("X-Request-Id", requestId);
      return requestId;
    },
    customProps: (req) => {
      const expressReq = req as Partial<Request>;
      if (expressReq.auth) {
        return {
          userId: expressReq.auth.user.id,
          isDemo: expressReq.auth.user.isDemo,
        };
      }
      return {};
    },
  });

  return middleware as unknown as RequestHandler;
}
