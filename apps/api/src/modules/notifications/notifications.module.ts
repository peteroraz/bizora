import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import type { Logger } from "pino";
import { APP_ENV, LOGGER, PUSH } from "../../tokens.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { NotificationController } from "./notification.controller.js";
import { NotificationService } from "./notification.service.js";
import { PushController } from "./push.controller.js";
import { PushInterceptor } from "./push.interceptor.js";
import { NoPushSender, RecordingPushSender, WebPushSender, vapidSubject } from "./push.sender.js";
import { PushService } from "./push.service.js";

@Module({
  imports: [TenantModule],
  controllers: [NotificationController, PushController],
  providers: [
    NotificationService,
    PushService,
    {
      provide: PUSH,
      inject: [APP_ENV, LOGGER],
      useFactory: (env: AppEnv, logger: Logger) => {
        if (!env.VAPID_PRIVATE_KEY) return new NoPushSender();
        try {
          if (env.NODE_ENV === "test") return new RecordingPushSender(env.VAPID_PRIVATE_KEY);
          return new WebPushSender(env.VAPID_PRIVATE_KEY, vapidSubject(publicWebOrigin(env)), logger);
        } catch (error) {
          // A key that is not a valid P-256 key (about 1 in 4 billion random ones): alerts stay off, the app runs.
          logger.error({ err: error instanceof Error ? error.message : String(error) }, "phone alerts off: VAPID_PRIVATE_KEY is not usable");
          return new NoPushSender();
        }
      },
    },
    { provide: APP_INTERCEPTOR, useClass: PushInterceptor },
  ],
  exports: [NotificationService, PUSH],
})
export class NotificationsModule {}
