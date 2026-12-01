import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }, // Mongo auto-deletes expired docs (TTL)
});

export const RefreshToken = mongoose.model('RefreshToken', schema);
