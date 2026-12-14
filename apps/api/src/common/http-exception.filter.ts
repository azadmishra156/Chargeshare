import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const isHttpException = exception instanceof HttpException;
    const statusCode = isHttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = isHttpException ? exception.getResponse() : undefined;
    const details = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    const message = details.message ?? (isHttpException ? exception.message : 'Internal server error');

    response.status(statusCode).json({
      statusCode,
      error: details.error ?? HttpStatus[statusCode],
      message,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }
}
