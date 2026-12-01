// One-time setup: create .env from .env.example with a fresh random JWT secret. Safe to re-run (never overwrites).
import fs from 'node:fs';
import crypto from 'node:crypto';

if (fs.existsSync('.env')) {
  console.log('.env already exists, leaving it alone');
} else {
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync('.env', fs.readFileSync('.env.example', 'utf8').replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${secret}`));
  console.log('.env created with a random JWT_ACCESS_SECRET');
}
