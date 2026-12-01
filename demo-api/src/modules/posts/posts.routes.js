import { Router } from 'express';
import { z } from 'zod';
import { Post } from '../../models/post.model.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import { AppError } from '../../utils/AppError.js';

const postSchema = z.object({ title: z.string().trim().min(1).max(200) });

const r = Router();
r.use(authenticate); // DEFAULT DENY: everything below needs a logged-in user

// list only MY posts
r.get('/', async (req, res) => res.json(await Post.find({ owner: req.user.id })));

// owner comes from the TOKEN, never from the request body
r.post('/', validate(postSchema), async (req, res) =>
  res.status(201).json(await Post.create({ ...req.body, owner: req.user.id })));

// LEVEL 2 — ownership: part of the QUERY, so someone else's post simply "doesn't exist" for you (404, not 403).
// Try removing `owner: req.user.id` → that's the IDOR bug (exercise 4).
r.patch('/:id', validate(postSchema), async (req, res) => {
  const post = await Post.findOneAndUpdate(
    { _id: req.params.id, owner: req.user.id }, req.body, { new: true });
  if (!post) throw new AppError(404, 'Post not found');
  res.json(post);
});

// LEVEL 1 — role: only admins may delete any post
r.delete('/:id', authorize('admin'), async (req, res) => {
  const post = await Post.findByIdAndDelete(req.params.id);
  if (!post) throw new AppError(404, 'Post not found');
  res.status(204).end();
});

export default r;
