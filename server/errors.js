export class ValidationError extends Error {
  constructor(message, fields = {}, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.fields = fields;
    this.statusCode = statusCode;
  }
}

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}
