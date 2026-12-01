import mongoose from 'mongoose';

export const Post = mongoose.model('Post', new mongoose.Schema({
  title: { type: String, required: true, maxlength: 200 },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
}, { timestamps: true }));
