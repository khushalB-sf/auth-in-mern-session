import 'dotenv/config';
import { z } from 'zod';

export const env = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  MONGO_URI: z.string().min(1),
  CLIENT_URL: z.url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 chars'),
}).parse(process.env); // app refuses to boot with a missing/weak secret
