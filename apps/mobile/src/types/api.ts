/** Error body produced by the API's HttpExceptionFilter. */
export interface ApiErrorBody {
  statusCode: number;
  error: string;
  /** Validation errors arrive as a list. */
  message: string | string[];
  timestamp: string;
  path: string;
}

/** Envelope of the paginated list routes. */
export interface Page<T> {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  results: T[];
}
