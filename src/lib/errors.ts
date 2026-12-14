export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new AppError("NOT_FOUND", `${what} not found`, 404);
export const forbidden = (msg = "Not allowed") => new AppError("FORBIDDEN", msg, 403);
export const conflict = (code: string, msg: string) => new AppError(code, msg, 409);
