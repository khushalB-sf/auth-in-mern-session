import { z } from 'zod';

// trim + lowercase first, THEN validate as email
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.object({
  email,
  password: z.string().min(8).max(72), // 72 = bcrypt's byte limit
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(72),
});

// zod drops unknown keys → a client sending {"role":"admin"} is silently ignored (mass-assignment protection)
// z.string() rejects objects      → {"email":{"$ne":null}} (NoSQL injection) never reaches Mongo
