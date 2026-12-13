import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type {
  LoginInput,
  SignupInput,
  ThemePreference,
  UpdateProfileInput,
  UserProfile,
} from "@tendril/shared";
import { withTransaction, type DbPool, type Queryable } from "../db/pool.js";
import { hashSessionToken, mapUserRowToProfile } from "../middleware/auth.js";
import { AppError } from "../middleware/security.js";

const scryptAsync = promisify(scryptCallback);
const SCRYPT_KEY_BYTES = 64;

interface UserDbRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  display_name: string;
  timezone: string;
  theme_preference: ThemePreference;
  is_demo: boolean;
  demo_expires_at: Date | null;
}

export async function hashPassword(password: string): Promise<string> {
  const saltHex = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, saltHex, SCRYPT_KEY_BYTES)) as Buffer;
  return `scrypt$${saltHex}$${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const saltHex = parts[1];
  const hashHex = parts[2];
  if (!saltHex || !hashHex) {
    return false;
  }
  const expected = Buffer.from(hashHex, "hex");
  const actual = (await scryptAsync(password, saltHex, expected.length)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function createSession(
  db: Queryable,
  userId: string,
  ttlHours: number,
): Promise<string> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  await db.query(
    `
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES ($1, $2, NOW() + make_interval(hours => $3))
    `,
    [tokenHash, userId, ttlHours],
  );
  return rawToken;
}

export async function signup(
  pool: DbPool,
  input: SignupInput,
  ttlHours: number,
): Promise<{ userProfile: UserProfile; sessionToken: string }> {
  const passwordHash = await hashPassword(input.password);

  return withTransaction(pool, async (client) => {
    try {
      const result = await client.query<UserDbRow>(
        `
          INSERT INTO users (email, password_hash, display_name, timezone)
          VALUES ($1, $2, $3, $4)
          RETURNING id, email, password_hash, display_name, timezone, theme_preference, is_demo, demo_expires_at
        `,
        [input.email, passwordHash, input.displayName, input.timezone],
      );
      const user = result.rows[0]!;
      const sessionToken = await createSession(client, user.id, ttlHours);
      return {
        userProfile: mapUserRowToProfile(user),
        sessionToken,
      };
    } catch (err) {
      if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
        throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists");
      }
      throw err;
    }
  });
}

export async function login(
  pool: DbPool,
  input: LoginInput,
  ttlHours: number,
): Promise<{ userProfile: UserProfile; sessionToken: string }> {
  const result = await pool.query<UserDbRow>(
    `
      SELECT id, email, password_hash, display_name, timezone, theme_preference, is_demo, demo_expires_at
      FROM users
      WHERE email = $1 AND is_demo = false
    `,
    [input.email],
  );

  const user = result.rows[0];
  if (!user || !user.password_hash) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const valid = await verifyPassword(input.password, user.password_hash);
  if (!valid) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const sessionToken = await createSession(pool, user.id, ttlHours);
  return {
    userProfile: mapUserRowToProfile(user),
    sessionToken,
  };
}

export async function logout(pool: DbPool, tokenHash: string): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
}

export async function updateProfile(
  pool: DbPool,
  userId: string,
  input: UpdateProfileInput,
): Promise<UserProfile> {
  const setClauses: string[] = [];
  const values: unknown[] = [userId];

  if (input.displayName !== undefined) {
    values.push(input.displayName);
    setClauses.push(`display_name = $${values.length}`);
  }
  if (input.timezone !== undefined) {
    values.push(input.timezone);
    setClauses.push(`timezone = $${values.length}`);
  }
  if (input.themePreference !== undefined) {
    values.push(input.themePreference);
    setClauses.push(`theme_preference = $${values.length}`);
  }

  const result = await pool.query<UserDbRow>(
    `
      UPDATE users
      SET ${setClauses.join(", ")}
      WHERE id = $1
      RETURNING id, email, password_hash, display_name, timezone, theme_preference, is_demo, demo_expires_at
    `,
    values,
  );

  const updated = result.rows[0];
  if (!updated) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found");
  }

  return mapUserRowToProfile(updated);
}
