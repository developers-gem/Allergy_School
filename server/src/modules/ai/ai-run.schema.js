// @ts-check
import mongoose from 'mongoose';

/** Provenance of one AI call, embedded in the draft it produced (never the prompt or output text). */
export const aiRunSchema = new mongoose.Schema(
  {
    task: String,
    provider: String,
    model: String,
    promptVersion: String,
    inputHash: String,
    status: String,
    errorCode: { type: String, default: null },
    startedAt: Date,
    completedAt: Date,
    latencyMs: Number,
    tokenUsage: { in: Number, out: Number },
  },
  { _id: false },
);

/** What reviewers see about a run. */
export const aiRunView = (r) =>
  r
    ? {
        task: r.task,
        provider: r.provider,
        model: r.model,
        promptVersion: r.promptVersion,
        status: r.status,
        errorCode: r.errorCode ?? null,
        completedAt: r.completedAt,
      }
    : null;
