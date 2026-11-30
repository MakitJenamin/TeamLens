import { Logger, type ArgumentsHost } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from './http-exception.filter.js';

const SECRET = 'SECRET-TURN-CONTENT';

function hostWithResponse() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  const host = {
    switchToHttp: () => ({ getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { host, res };
}

/** Lỗi postgres.js giống hệt hình dạng đo được: `detail` và `where` chứa giá trị. */
function postgresError(): Error {
  return Object.assign(new Error('unsupported Unicode escape sequence'), {
    name: 'PostgresError',
    code: '22P05',
    detail: `\\u0000 cannot be converted to text. ${SECRET}`,
    where: `JSON data, line 1: {"text":"${SECRET}...`,
  });
}

describe('HttpExceptionFilter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lỗi query Drizzle: log mã và nguyên nhân, không log params', () => {
    const logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { host, res } = hostWithResponse();
    const error = new DrizzleQueryError(
      `insert into "turns" values ($1, '${SECRET}')`,
      // Nội dung turn hay chứa stack trace: dòng `    at ...` trong params không được lọt vào log.
      ['b6f1', `{"text":"${SECRET}"}\n    at SECRET-FRAME (x.ts:1:1)`],
      postgresError(),
    );

    new HttpExceptionFilter().catch(error, host);

    const output = logged.mock.calls.flat().map(String).join('\n');
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain('SECRET-FRAME');
    expect(output).toContain('22P05');
    expect(output).toContain('unsupported Unicode escape sequence');
    expect(output).toMatch(/\n\s+at /);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it('lỗi query Drizzle: không log message của Postgres, vì message có thể trích giá trị', () => {
    const logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { host } = hostWithResponse();
    const cause = Object.assign(
      new Error('invalid input syntax for type uuid: "SECRET-VALUE"'),
      { name: 'PostgresError', code: '22P02', routine: 'string_to_uuid' },
    );
    const error = new DrizzleQueryError(
      'select * from "sessions" where "id" = $1',
      ['SECRET-VALUE'],
      cause,
    );

    new HttpExceptionFilter().catch(error, host);

    const output = logged.mock.calls.flat().map(String).join('\n');
    expect(output).not.toContain('SECRET-VALUE');
    expect(output).toContain('22P02');
    expect(output).toContain('string_to_uuid');
  });
});
