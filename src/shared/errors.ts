import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { ZodError } from "zod";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown;
  readonly diagnostic: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
    diagnostic?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.diagnostic = diagnostic;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, "bad_request", message, details);

export const unauthorized = (message = "Autenticacao necessaria.") =>
  new AppError(401, "unauthorized", message);

export const forbidden = (message = "Acesso negado.") =>
  new AppError(403, "forbidden", message);

export const reauthenticationRequired = () =>
  new AppError(
    403,
    "reauthentication_required",
    "Entre novamente antes de realizar esta operacao sensivel.",
  );

export const notFound = (message = "Recurso nao encontrado.") =>
  new AppError(404, "not_found", message);

export const conflict = (message: string, details?: unknown) =>
  new AppError(409, "conflict", message, details);

export const payloadTooLarge = (message: string) =>
  new AppError(413, "payload_too_large", message);

export const unprocessable = (message: string, details?: unknown) =>
  new AppError(422, "unprocessable_entity", message, details);

export const upstreamFailure = (
  message = "Servico indisponivel no momento.",
  diagnostic?: unknown,
) => new AppError(502, "upstream_failure", message, undefined, diagnostic);

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

function body(code: string, message: string, details?: unknown): ErrorBody {
  return details === undefined
    ? { error: { code, message } }
    : { error: { code, message, details } };
}

export function errorHandler(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (error instanceof AppError) {
    if (error.statusCode >= 500) {
      request.log.error(
        { err: error, diagnostic: error.diagnostic },
        error.message,
      );
    } else {
      request.log.info({ code: error.code }, error.message);
    }
    void reply
      .status(error.statusCode)
      .send(body(error.code, error.message, error.details));
    return;
  }

  if (hasZodFastifySchemaValidationErrors(error)) {
    void reply.status(400).send(
      body(
        "validation_error",
        "Os dados enviados sao invalidos.",
        error.validation.map((issue) => ({
          path: issue.instancePath,
          message: issue.message,
        })),
      ),
    );
    return;
  }

  if (error instanceof ZodError) {
    void reply.status(400).send(
      body(
        "validation_error",
        "Os dados enviados sao invalidos.",
        error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      ),
    );
    return;
  }

  const statusCode = error.statusCode ?? 500;

  if (statusCode === 429) {
    void reply
      .status(429)
      .send(body("rate_limited", "Muitas requisicoes. Tente novamente em instantes."));
    return;
  }

  if (statusCode < 500) {
    const safeErrors: Record<number, { code: string; message: string }> = {
      400: { code: "bad_request", message: "Requisicao invalida." },
      401: { code: "unauthorized", message: "Autenticacao necessaria." },
      403: { code: "forbidden", message: "Acesso negado." },
      404: { code: "not_found", message: "Recurso nao encontrado." },
      405: { code: "method_not_allowed", message: "Metodo nao permitido." },
      413: { code: "payload_too_large", message: "Conteudo enviado muito grande." },
      415: { code: "unsupported_media_type", message: "Formato de conteudo nao suportado." },
    };
    const safe = safeErrors[statusCode] ?? {
      code: "bad_request",
      message: "A requisicao nao pode ser concluida.",
    };
    request.log.info(
      { code: error.code ?? "fastify_client_error", statusCode },
      "Requisicao recusada",
    );
    void reply.status(statusCode).send(body(safe.code, safe.message));
    return;
  }

  request.log.error({ err: error }, "Erro nao tratado");
  void reply
    .status(500)
    .send(body("internal_error", "Erro interno. Tente novamente mais tarde."));
}
