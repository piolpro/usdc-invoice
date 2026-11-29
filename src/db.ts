export type SqlValue = string | number | bigint | null;

/** Minimal async SQL interface implemented by Cloudflare D1 and node:sqlite. */
export interface Db {
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T | null>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
}

interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
      run(): Promise<{ meta: { changes?: number } }>;
    };
  };
}

export function d1Db(d1: D1Like): Db {
  return {
    async all<T>(sql: string, params: SqlValue[] = []) {
      return (await d1.prepare(sql).bind(...params).all<T>()).results;
    },
    async first<T>(sql: string, params: SqlValue[] = []) {
      return d1.prepare(sql).bind(...params).first<T>();
    },
    async run(sql: string, params: SqlValue[] = []) {
      const r = await d1.prepare(sql).bind(...params).run();
      return { changes: r.meta.changes ?? 0 };
    },
  };
}

export function isUniqueViolation(err: unknown): boolean {
  return /UNIQUE constraint failed/i.test(String((err as Error)?.message ?? err));
}
