import { HttpException, HttpStatus } from '@nestjs/common';

import type { ThrottlerLimitDetail } from './throttler.types';

/** Thrown when a window's limit is exceeded. Carries the exceeded-limit detail for filters/interceptors. */
export class ThrottlerException extends HttpException {
  constructor(
    message = 'Too Many Requests',
    readonly detail?: ThrottlerLimitDetail,
  ) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
