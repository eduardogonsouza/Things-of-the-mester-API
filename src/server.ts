import { buildApp } from "./app.js";
import { env } from "./config.js";

const app = await buildApp();

(["SIGINT", "SIGTERM"] as const).forEach((signal) => {
  process.once(signal, () => {
    app.log.info({ signal }, "Encerrando o servidor");
    void app.close().then(() => process.exit(0));
  });
});

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error, "Falha ao iniciar o servidor");
  process.exit(1);
}
