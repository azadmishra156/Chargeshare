import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
/** Keeps the OFFSET a caller can request within reason. */
export const MAX_PAGE = 10_000;

/** Same parameters and limits as nearby discovery. */
export class PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize?: number = DEFAULT_PAGE_SIZE;
}

export interface Page<T> {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  results: T[];
}

/** The `skip`, `take` and response envelope for one page. */
export function pageWindow(query: PageQueryDto) {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  return {
    skip: (page - 1) * pageSize,
    take: pageSize,
    toPage: <T>(total: number, results: T[]): Page<T> => ({
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      results,
    }),
  };
}
