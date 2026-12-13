import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config.js";
import { loadOptionalEnvFile } from "../src/config.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDbPool, type DbPool } from "../src/db/pool.js";
import { createApp } from "../src/app.js";

loadOptionalEnvFile();

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL must be set in .env or environment to run API integration tests");
}

const TEST_CONFIG: AppConfig = {
  port: 3000,
  nodeEnv: "test",
  databaseUrl: testDatabaseUrl,
  appOrigin: "http://localhost:5173",
  sessionTtlHours: 168,
  trustProxy: 0,
};

describe("auth and live demo API integration", () => {
  let pool: DbPool;

  beforeAll(async () => {
    pool = createDbPool(testDatabaseUrl);
    await runMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE TABLE users CASCADE");
  });

  afterAll(async () => {
    await pool.end();
  });

  it("responds on /healthz and /readyz", async () => {
    const app = createApp(pool, TEST_CONFIG);

    const health = await request(app).get("/healthz");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: "ok" });
    expect(health.headers["x-request-id"]).toBeTruthy();

    const ready = await request(app).get("/readyz");
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: "ready" });
  });

  it("supports signup, duplicate guard, profile updates, logout, and login", async () => {
    const app = createApp(pool, TEST_CONFIG);
    const agent = request.agent(app);

    const signupRes = await agent.post("/api/auth/signup").send({
      email: "atlas@example.com",
      password: "strong-password-123",
      displayName: "ATLAS",
      timezone: "America/Toronto",
    });
    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.email).toBe("atlas@example.com");
    expect(signupRes.body.user.isDemo).toBe(false);

    const dupRes = await request(app).post("/api/auth/signup").send({
      email: "ATLAS@example.com",
      password: "strong-password-123",
      displayName: "ATLAS",
      timezone: "UTC",
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe("EMAIL_IN_USE");

    const meRes = await agent.get("/api/auth/me");
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.displayName).toBe("ATLAS");

    const patchRes = await agent.patch("/api/users/me").send({
      displayName: "ATLAS Updated",
      themePreference: "dark",
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.user.displayName).toBe("ATLAS Updated");
    expect(patchRes.body.user.themePreference).toBe("dark");

    const logoutRes = await agent.post("/api/auth/logout");
    expect(logoutRes.status).toBe(204);

    const unauthMe = await agent.get("/api/auth/me");
    expect(unauthMe.status).toBe(401);

    const badLogin = await agent.post("/api/auth/login").send({
      email: "atlas@example.com",
      password: "wrong-password",
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await agent.post("/api/auth/login").send({
      email: "atlas@example.com",
      password: "strong-password-123",
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.user.displayName).toBe("ATLAS Updated");
  });

  it("blocks cross-origin mutating requests via CSRF Origin check", async () => {
    const app = createApp(pool, TEST_CONFIG);

    const res = await request(app)
      .post("/api/demo")
      .set("Origin", "https://evil.example")
      .send({ timezone: "UTC" });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("CSRF_ORIGIN_REJECTED");
  });

  it("provisions 90-day live demo, reuses valid cookie, resets, and converts with session rotation", async () => {
    const app = createApp(pool, TEST_CONFIG);
    const demoAgent = request.agent(app);

    const firstDemo = await demoAgent
      .post("/api/demo")
      .send({ timezone: "America/Toronto" });
    expect(firstDemo.status).toBe(201);
    expect(firstDemo.body.reused).toBe(false);
    expect(firstDemo.body.user.isDemo).toBe(true);
    const demoUserId: string = firstDemo.body.user.id;
    const oldDemoCookie = firstDemo.headers["set-cookie"];
    expect(oldDemoCookie).toBeTruthy();

    const habitsRes = await pool.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM habits WHERE user_id = $1",
      [demoUserId],
    );
    const routinesRes = await pool.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM routines WHERE user_id = $1",
      [demoUserId],
    );
    const logsRes = await pool.query<{ cnt: number }>(
      `
        SELECT COUNT(*)::int AS cnt
        FROM habit_logs l
        JOIN habits h ON h.id = l.habit_id
        WHERE h.user_id = $1
      `,
      [demoUserId],
    );
    expect(habitsRes.rows[0]?.cnt).toBe(5);
    expect(routinesRes.rows[0]?.cnt).toBe(2);
    expect(logsRes.rows[0]?.cnt ?? 0).toBeGreaterThan(250);

    // Clicking Try Live Demo again with existing demo cookie reuses same user
    const reusedDemo = await demoAgent
      .post("/api/demo")
      .send({ timezone: "America/Toronto" });
    expect(reusedDemo.status).toBe(200);
    expect(reusedDemo.body.reused).toBe(true);
    expect(reusedDemo.body.user.id).toBe(demoUserId);

    // Reset keeps user ID and re-seeds cleanly
    const resetRes = await demoAgent.post("/api/demo/reset");
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.user.id).toBe(demoUserId);

    // Create another permanent user to test duplicate email conflict on demo conversion
    await request(app).post("/api/auth/signup").send({
      email: "taken@example.com",
      password: "password-1234",
      displayName: "Existing",
      timezone: "UTC",
    });

    const conflictConvert = await demoAgent.post("/api/demo/convert").send({
      email: "taken@example.com",
      password: "new-password-123",
      displayName: "Converted",
    });
    expect(conflictConvert.status).toBe(409);
    expect(conflictConvert.body.code).toBe("EMAIL_IN_USE");

    // Successful conversion rotates session cookie and preserves habits
    const okConvert = await demoAgent.post("/api/demo/convert").send({
      email: "converted@example.com",
      password: "new-password-123",
      displayName: "Converted Explorer",
    });
    expect(okConvert.status).toBe(200);
    expect(okConvert.body.user.isDemo).toBe(false);
    expect(okConvert.body.user.demoExpiresAt).toBeNull();
    expect(okConvert.body.user.email).toBe("converted@example.com");

    // Old demo cookie must be invalidated after conversion
    const staleRes = await request(app)
      .get("/api/auth/me")
      .set("Cookie", oldDemoCookie!);
    expect(staleRes.status).toBe(401);

    // New rotated cookie on demoAgent remains authenticated
    const newMe = await demoAgent.get("/api/auth/me");
    expect(newMe.status).toBe(200);
    expect(newMe.body.user.email).toBe("converted@example.com");

    const preservedHabits = await pool.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM habits WHERE user_id = $1",
      [demoUserId],
    );
    expect(preservedHabits.rows[0]?.cnt).toBe(5);
  });

  it("enforces demo IP rate limit and global active demo cap", async () => {
    const rateLimitedApp = createApp(pool, TEST_CONFIG, { demoRateLimitMax: 2 });

    const r1 = await request(rateLimitedApp).post("/api/demo").send({ timezone: "UTC" });
    const r2 = await request(rateLimitedApp).post("/api/demo").send({ timezone: "UTC" });
    const r3 = await request(rateLimitedApp).post("/api/demo").send({ timezone: "UTC" });

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(429);
    expect(r3.body.code).toBe("DEMO_RATE_LIMITED");

    const cappedApp = createApp(pool, TEST_CONFIG, {
      demoRateLimitMax: 50,
      maxActiveDemos: 2,
    });
    const capRes = await request(cappedApp).post("/api/demo").send({ timezone: "UTC" });
    expect(capRes.status).toBe(503);
    expect(capRes.body.code).toBe("DEMO_CAPACITY_REACHED");
  });
});
