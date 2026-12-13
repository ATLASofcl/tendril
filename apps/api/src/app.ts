import express, { type Express } from "express";
import type { HealthResponse } from "@tendril/shared";

export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get("/healthz", (_req, res) => {
    const payload: HealthResponse = { status: "ok" };
    res.json(payload);
  });

  return app;
}
