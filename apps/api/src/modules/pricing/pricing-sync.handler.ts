import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { Permission } from "@bizora/contracts";
import { SyncHandlerRegistry } from "../sync/sync-handler.registry.js";
import { StockReceiptService } from "./stock-receipt.service.js";

/**
 * A delivery recorded with no network (ADR-105): the same as Record a delivery online, with the same permissions
 * (stock in and buying). The delivery's ID, made on the phone, keeps a resend from recording it twice.
 */
@Injectable()
export class PricingSyncHandler implements OnModuleInit {
  constructor(
    @Inject(SyncHandlerRegistry) private readonly registry: SyncHandlerRegistry,
    @Inject(StockReceiptService) private readonly receipts: StockReceiptService,
  ) {}

  onModuleInit() {
    this.registry.register({
      type: "stock.receipt",
      anyOf: [Permission.STOCK_RECEIVE],
      allOf: [Permission.STOCK_RECEIVE, Permission.PURCHASES_MANAGE],
      handle: async (tenant, operation) => ({ receipt: await this.receipts.create(tenant, operation.payload) }),
    });
  }
}
