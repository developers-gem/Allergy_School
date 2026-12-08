// @ts-check
import mongoose from 'mongoose';
import { z } from 'zod';

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid identifier.');
export const toObjectId = (id) => new mongoose.Types.ObjectId(String(id));
export const isObjectId = (id) => /^[a-f0-9]{24}$/i.test(String(id));
