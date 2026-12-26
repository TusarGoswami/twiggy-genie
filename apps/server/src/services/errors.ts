export class ServiceError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: 400 | 401 | 403 | 404 | 409 | 422,
    message: string,
    public readonly nextStep?: string,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}
