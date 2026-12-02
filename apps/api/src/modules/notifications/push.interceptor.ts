import { type CallHandler, type ExecutionContext, Inject, Injectable, type NestInterceptor } from "@nestjs/common";
import type { Request } from "express";
import { concatMap, type Observable } from "rxjs";
import { PushService } from "./push.service.js";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Phones ask for their notifications every minute while the app is open; that sends any alert still waiting. */
const INBOX = "/api/v1/notifications";

/**
 * Sends phone alerts (ADR-083) at the end of each change that worked, once its transaction is saved, before the
 * answer goes back: Cloud Run gives no CPU after the answer, so work left for later may never run. Alerts are sent
 * together, each with a 4-second limit, so the wait is short, and only when there is something to send.
 */
@Injectable()
export class PushInterceptor implements NestInterceptor {
  constructor(@Inject(PushService) private readonly push: PushService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const request = context.switchToHttp().getRequest<Request>();
    if (!WRITES.has(request.method) && !(request.method === "GET" && request.path === INBOX)) return next.handle();
    return next.handle().pipe(
      concatMap(async (value) => {
        await this.push.drain();
        return value;
      }),
    );
  }
}
