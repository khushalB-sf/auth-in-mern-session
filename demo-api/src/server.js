import mongoose from 'mongoose';
import { env } from './config/env.js';
import app from './app.js';

mongoose.set('sanitizeFilter', true); // 2nd layer vs NoSQL injection (zod is the 1st)
await mongoose.connect(env.MONGO_URI);
app.listen(env.PORT, () => console.log(`API on http://localhost:${env.PORT}`));
