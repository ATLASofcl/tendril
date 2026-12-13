import { z } from "zod";

export const TENDRIL_APP_NAME = "Tendril" as const;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
