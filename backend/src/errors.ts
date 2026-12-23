// Xatolik HTTP status bilan. Error handler shu sinfni javobga aylantiradi.
export class HttpError extends Error {
  // details: mijozga qaytadigan tuzilmali ma'lumot (masalan, qaysi savat qatori o'zgargan)
  details?: unknown;
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function idOf(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'id noto\'g\'ri');
  return n;
}
