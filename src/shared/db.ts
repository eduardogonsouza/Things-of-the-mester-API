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

/**
 * Traduz um erro do PostgREST/Postgres para um `AppError` com mensagem segura.
 *
 * A RLS aparece aqui como violacao de policy (`42501`) ou como ausencia de
 * linhas: quando o usuario nao e dono do recurso, o banco simplesmente nao o
 * devolve. Nos dois casos a resposta e deliberadamente generica para nao
 * revelar a existencia de recursos de outra conta.
 */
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

/** Devolve os dados ou converte o erro. Use quando a ausencia de linha e valida. */
export function unwrap<T>(result: PostgrestResult<T>, subject: string): T | null {
  if (result.error) {
    throw translateDbError(result.error, subject);
  }
  return result.data;
}

/** Igual a `unwrap`, mas trata ausencia de linha como 404. */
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

/** Devolve lista vazia quando nao ha linhas. */
export function unwrapList<T>(
  result: PostgrestResult<T[]>,
  subject: string,
): T[] {
  return unwrap(result, subject) ?? [];
}
