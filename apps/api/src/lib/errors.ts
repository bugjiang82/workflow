export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export const badRequest = (m: string) => new HttpError(400, 'bad_request', m);
export const unauthorized = (m = '请先登录') => new HttpError(401, 'unauthorized', m);
export const forbidden = (m: string) => new HttpError(403, 'forbidden', m);
export const notFound = (m: string) => new HttpError(404, 'not_found', m);
export const conflict = (m: string) => new HttpError(409, 'conflict', m);
