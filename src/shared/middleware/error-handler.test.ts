import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { errorHandler } from './error-handler.js';

function mockReqRes(headersSent = false) {
  const req = { log: { error: vi.fn() } } as unknown as Request;
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const res = {
    headersSent,
    status,
    json,
    setHeader: vi.fn(),
  } as unknown as Response;
  const next = vi.fn();
  return { req, res, status, json, next };
}

describe('errorHandler', () => {
  it('delegates to next(err) when headers have already been sent', () => {
    const { req, res, status, next } = mockReqRes(true);
    const err = new Error('boom');

    errorHandler(err, req, res, next);

    expect(next).toHaveBeenCalledWith(err);
    expect(status).not.toHaveBeenCalled();
  });

  it.each([
    { type: 'entity.parse.failed', expectedStatus: 400, expectedCode: 'INVALID_JSON' },
    { type: 'entity.verify.failed', expectedStatus: 400, expectedCode: 'INVALID_REQUEST_BODY' },
    { type: 'request.size.invalid', expectedStatus: 400, expectedCode: 'INVALID_CONTENT_LENGTH' },
    { type: 'request.aborted', expectedStatus: 400, expectedCode: 'REQUEST_ABORTED' },
    { type: 'entity.too.large', expectedStatus: 413, expectedCode: 'PAYLOAD_TOO_LARGE' },
    { type: 'encoding.unsupported', expectedStatus: 415, expectedCode: 'UNSUPPORTED_ENCODING' },
    { type: 'charset.unsupported', expectedStatus: 415, expectedCode: 'UNSUPPORTED_CHARSET' },
  ])(
    'maps body-parser error "$type" to $expectedStatus $expectedCode',
    ({ type, expectedStatus, expectedCode }) => {
      const { req, res, status, json, next } = mockReqRes();
      const err = Object.assign(new Error('bad body'), { type });

      errorHandler(err, req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(expectedStatus);
      expect(json).toHaveBeenCalledWith({
        success: false,
        error: { code: expectedCode, message: expect.any(String) },
      });
    },
  );

  it('logs unexpected errors and returns 500', () => {
    const { req, res, status, json, next } = mockReqRes();
    const err = new Error('unexpected failure');

    errorHandler(err, req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(req.log.error).toHaveBeenCalledWith({ err }, 'Unhandled error');
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong.' },
    });
  });
});
