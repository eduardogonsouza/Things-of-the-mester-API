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
    case "42P01":
    case "42703":
    case "PGRST205":
      return upstreamFailure("Servico indisponivel no momento.", {
        subject,
        reason: "schema_mismatch",
        hint: "Uma migration pendente pode nao ter sido aplicada no banco.",
        pgCode: error.code,
        pgMessage: error.message,
      });
    default:
      return upstreamFailure("Servico indisponivel no momento.", {
        subject,
        pgCode: error.code,
        pgMessage: error.message,
        pgDetails: error.details,
      });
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
