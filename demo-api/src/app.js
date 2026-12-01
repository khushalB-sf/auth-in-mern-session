import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import authRoutes from './modules/auth/auth.routes.js';
import postRoutes from './modules/posts/posts.routes.js';
import { errorHandler } from './middlewares/errorHandler.js';

const app = express();
app.use(helmet());                                              // secure headers
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));   // NEVER origin:'*' with credentials
app.use(express.json({ limit: '10kb' }));                       // small body limit
app.use(cookieParser());

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);

app.use(errorHandler); // always last
export default app;
