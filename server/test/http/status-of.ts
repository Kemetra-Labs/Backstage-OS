// Test-only: the HTTP status a controller call ends with, called directly (no Nest pipeline): 200 when it resolves, the
// HttpException status when it throws one, -1 for anything else (never mistaken for a refusal).
import { HttpException } from '@nestjs/common';

export async function statusOf(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}
