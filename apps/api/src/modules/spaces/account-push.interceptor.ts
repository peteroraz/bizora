import { type CallHandler, type ExecutionContext, Inject, Injectable, type NestInterceptor } from "@nestjs/common";
import type { Request } from "express";
import { concatMap, type Observable } from "rxjs";
import { AccountNotificationsService } from "./account-notifications.service.js";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const INBOX = "/api/v1/me/notifications";

/** Sends a person's phone alerts (ADR-112) at the end of each change that worked, as business alerts are (ADR-083). */
@Injectable()
export class AccountPushInterceptor implements NestInterceptor {
  constructor(@Inject(AccountNotificationsService) private readonly notifications: AccountNotificationsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const request = context.switchToHttp().getRequest<Request>();
    if (!WRITES.has(request.method) && !(request.method === "GET" && request.path === INBOX)) return next.handle();
    return next.handle().pipe(
      concatMap(async (value) => {
        await this.notifications.drain();
        return value;
      }),
    );
  }
}
