// @ts-check
import mongoose from 'mongoose';
import { ApiError } from '../utils/api-error.js';
import { logger } from '../utils/logger.js';

export function notFoundHandler(_req, _res, next) {
  next(new ApiError(404, 'NOT_FOUND', 'Route not found.'));
}

/** Converts every error into the standard envelope. Internal details are logged, never returned. */
export function errorHandler(err, req, res, _next) {
  const apiError = toApiError(err);
  if (apiError.status >= 500) {
    logger.error(
      { err: { name: err?.name, message: err?.message, stack: err?.stack }, requestId: req.id },
      'Unhandled error',
    );
  }
  res.status(apiError.status).json({
    error: {
      code: apiError.code,
      message: apiError.message,
      ...(apiError.details ? { details: apiError.details } : {}),
      requestId: req.id,
    },
  });
}

function toApiError(err) {
  if (err instanceof ApiError) return err;
  if (err?.type === 'entity.parse.failed')
    return new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
  if (err?.type === 'entity.too.large')
    return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      location: 'body',
      path: e.path,
      message: 'Invalid value.',
    }));
    return new ApiError(422, 'VALIDATION_FAILED', 'Some fields are invalid.', details);
  }
  if (err instanceof mongoose.Error.CastError) return new ApiError(404, 'NOT_FOUND', 'Not found.');
  if (err?.name === 'CompletionImmutableError')
    return new ApiError(
      409,
      'COMPLETION_LOCKED',
      'Training records cannot be changed. Void it with a reason instead.',
    );
  if (err?.name === 'TranslationLockedError')
    return new ApiError(
      409,
      'TRANSLATION_LOCKED',
      'An approved translation cannot be edited. Start a new translation.',
    );
  if (err?.name === 'IncidentRecordLockedError')
    return new ApiError(
      409,
      'INCIDENT_RECORD_LOCKED',
      'This incident record cannot be changed. Add an addendum.',
    );
  if (err?.name === 'GuidanceLockedError') return new ApiError(409, 'GUIDANCE_LOCKED', err.message);
  if (err?.name === 'TaskHistoryLockedError')
    return new ApiError(409, 'TASK_HISTORY_LOCKED', 'Task history cannot be changed.');
  if (err?.name === 'DecisionImmutableError')
    return new ApiError(409, 'DECISION_LOCKED', 'Cafeteria decisions cannot be changed. Start a new review.');
  if (err?.name === 'PlanVersionImmutableError')
    return new ApiError(
      409,
      'PLAN_VERSION_LOCKED',
      'Approved plan versions cannot be changed. Draft a new version.',
    );
  if (err?.code === 11000)
    return new ApiError(409, 'DUPLICATE', 'A record with these details already exists.');
  return new ApiError(500, 'INTERNAL', 'Something went wrong. Please try again.');
}
