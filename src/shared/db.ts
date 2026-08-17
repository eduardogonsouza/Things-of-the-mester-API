import type { PostgrestError } from "@supabase/supabase-js";
import {
  AppError,
  badRequest,
  conflict,
  forbidden,
  notFound,
  upstreamFailure,
} from "./errors.js";

interface PostgrestResult<T> {
  data: T | null;
  error: PostgrestError | null;
}

export function translateDbError(error: PostgrestError, subject: string): AppError {
  switch (error.code) {
    case "23505":
      return conflict(`${subject} ja existe.`);
    case "23503":
      return badRequest(`${subject} referencia um registro inexistente.`);
    case "23514":
      return badRequest(`${subject} viola uma restricao de validacao.`);
    case "42501":
      return forbidden();
    case "PGRST116":
      return notFound();
    default:
      return upstreamFailure();
  }
}

export function unwrap<T>(result: PostgrestResult<T>, subject: string): T | null {
  if (result.error) {
    throw translateDbError(result.error, subject);
  }
  return result.data;
}

export function unwrapRequired<T>(
  result: PostgrestResult<T>,
  subject: string,
): T {
  const data = unwrap(result, subject);
  if (data === null) {
    throw notFound(`${subject} nao encontrado.`);
  }
  return data;
}

export function unwrapList<T>(
  result: PostgrestResult<T[]>,
  subject: string,
): T[] {
  return unwrap(result, subject) ?? [];
}
