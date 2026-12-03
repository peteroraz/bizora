import { DynamicModule, Global, Module } from "@nestjs/common";
import type { AppEnv } from "@bizora/config/env";
import type { Logger } from "pino";
import type { AppDatabase } from "../../db/database.js";
import { APP_ENV, DB, EMAIL, LOGGER } from "../../tokens.js";
import { ConsoleEmailAdapter } from "./console-email.adapter.js";
import { RecordedEmail } from "./recorded-email.js";
import { ResendEmailAdapter } from "./resend-email.adapter.js";

@Global()
@Module({})
export class EmailModule {
  static register(): DynamicModule {
    return {
      module: EmailModule,
      providers: [
        {
          provide: EMAIL,
          inject: [APP_ENV, LOGGER, DB],
          useFactory: (env: AppEnv, logger: Logger, db: AppDatabase) => {
            const adapter =
              env.EMAIL_PROVIDER === "resend" && env.EMAIL_API_KEY && env.EMAIL_FROM
                ? new ResendEmailAdapter(env.EMAIL_API_KEY, env.EMAIL_FROM, logger)
                : new ConsoleEmailAdapter(logger, env.NODE_ENV === "development");
            // Each send is noted for support (ADR-086).
            return new RecordedEmail(adapter, db, logger);
          },
        },
      ],
      exports: [EMAIL],
    };
  }
}
