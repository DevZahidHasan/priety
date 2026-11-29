export type AppError = {
  message: string;
  code: string;
  status: number;
};

export type ErrorCode =
  | 'DISCOVERY_FAILED'
  | 'SKILL_NOT_FOUND'
  | 'SKILL_ALREADY_EXISTS'
  | 'INVALID_SKILL_METADATA'
  | 'INSTALL_FAILED'
  | 'REMOVE_FAILED'
  | 'UPDATE_FAILED'
  | 'ADAPTER_FAILED'
  | 'PRESET_NOT_FOUND'
  | 'PRESET_INVALID'
  | 'PRESET_MISSING_SKILL'
  | 'INVALID_ARGUMENT'
  | 'IO_ERROR'
  | 'UNKNOWN_ERROR';

export class PrietyError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;

  public constructor(message: string, code: ErrorCode = 'UNKNOWN_ERROR', status = 500) {
    super(message);
    this.name = 'PrietyError';
    this.code = code;
    this.status = status;
  }

  public toAppError(): AppError {
    return {
      message: this.message,
      code: this.code,
      status: this.status,
    };
  }
}

export function normalizeError(error: unknown, fallbackCode: ErrorCode = 'UNKNOWN_ERROR', fallbackStatus = 500): AppError {
  if (error instanceof PrietyError) {
    return error.toAppError();
  }
  if (isAppError(error)) {
    return error;
  }
  if (error instanceof Error) {
    return {
      message: error.message,
      code: fallbackCode,
      status: fallbackStatus,
    };
  }
  return {
    message: typeof error === 'string' ? error : 'An unexpected error occurred',
    code: fallbackCode,
    status: fallbackStatus,
  };
}

export function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record['message'] === 'string' &&
    typeof record['code'] === 'string' &&
    typeof record['status'] === 'number'
  );
}
