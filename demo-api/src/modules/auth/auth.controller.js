import bcrypt from 'bcrypt';
import { User } from '../../models/user.model.js';
import { AppError } from '../../utils/AppError.js';
import { cookieOpts, issueTokens, findAndConsumeRefresh, revokeRefresh, revokeAll } from './tokens.js';

const COST = 12;
// compared against when the email doesn't exist → response time doesn't reveal which emails are registered
const DUMMY_HASH = await bcrypt.hash('dummy-password', COST);
const publicUser = (u) => ({ id: u.id, email: u.email, role: u.role });

export const register = async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await User.create({ email, password: await bcrypt.hash(password, COST) }); // role = default 'user'
    res.status(201).json({ accessToken: await issueTokens(res, user), user: publicUser(user) });
  } catch (e) {
    if (e.code === 11000) throw new AppError(409, 'Email already registered'); // unique index = source of truth (no race)
    throw e;
  }
};

export const login = async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email }).select('+password');
  const ok = await bcrypt.compare(password, user?.password ?? DUMMY_HASH); // always do the work
  if (!user || !ok) throw new AppError(401, 'Invalid email or password');   // generic message
  res.json({ accessToken: await issueTokens(res, user), user: publicUser(user) });
};

export const refresh = async (req, res) => {
  const raw = req.cookies.rt;
  if (!raw) throw new AppError(401, 'No refresh token');
  const doc = await findAndConsumeRefresh(raw); // rotation: the old one is dead from now on
  if (!doc || doc.expiresAt < new Date()) throw new AppError(401, 'Session expired, please log in');
  const user = await User.findById(doc.user);
  if (!user) throw new AppError(401, 'User no longer exists');
  res.json({ accessToken: await issueTokens(res, user) });
};

export const logout = async (req, res) => {
  if (req.cookies.rt) await revokeRefresh(req.cookies.rt);
  res.clearCookie('rt', cookieOpts); // path must match or the browser won't delete it
  res.status(204).end();
};

// "log me out everywhere" — also call this after a password change
export const logoutAll = async (req, res) => {
  await revokeAll(req.user.id);
  res.clearCookie('rt', cookieOpts);
  res.status(204).end();
};

export const me = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) throw new AppError(401, 'User no longer exists');
  res.json({ user: publicUser(user) });
};
