// @ts-check
import mongoose from 'mongoose';
import { z } from 'zod';

export const objectIdSchema = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid identifier.');
export const toObjectId = (id) => new mongoose.Types.ObjectId(String(id));
export const isObjectId = (id) => /^[a-fA-F0-9]{24}$/.test(String(id));
