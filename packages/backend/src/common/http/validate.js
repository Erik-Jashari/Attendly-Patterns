// Request validation with zod schemas. A controller declares the shape it accepts, and the request
// never reaches the business layer with missing fields, wrong types or unknown extra fields.
import { HttpError } from './error-handler.js';

/**
 * Middleware: replaces req.body with the parsed (and trimmed/converted) value, or answers 400.
 * @param {import('zod').ZodType} schema
 * @returns {import('express').RequestHandler}
 */
export function validateBody(schema) {
  return (req, _res, next) => {
    req.body = parse(schema, req.body ?? {});
    next();
  };
}

/**
 * Middleware for the query string (?from=...&to=...). The parsed value is in req.validQuery,
 * because Express 5 makes req.query read-only.
 * @param {import('zod').ZodType} schema
 * @returns {import('express').RequestHandler}
 */
export function validateQuery(schema) {
  return (req, _res, next) => {
    req.validQuery = parse(schema, req.query ?? {});
    next();
  };
}

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.join('.');
  throw new HttpError(400, field ? `${field}: ${issue.message}` : issue.message);
}
