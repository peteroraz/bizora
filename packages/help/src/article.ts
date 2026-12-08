import { businessTypeSchema, roleSchema, traderModuleSchema } from "@bizora/contracts";
import { z } from "zod";

/** "all", or a list from the given choices. */
const allOr = <T extends z.ZodTypeAny>(item: T) => z.union([z.literal("all"), z.array(item).min(1)]);

/**
 * One help article (ADR-095): how to do one thing in Bizora, written for traders. The fields let Zora answer for the
 * person asking: only what their role may do, in their kind of business, with the screen to open.
 */
export const helpArticleMetaSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "use lower-case words joined by -"),
  title: z.string().min(3).max(80),
  /** The part of the app it belongs to; an article in a part someone cannot see is not offered to them. */
  module: traderModuleSchema,
  /** Who can do it. "all" when any member can. */
  roles: allOr(roleSchema),
  /** Kinds of business it is for. "all" for every kind. */
  businessTypes: allOr(businessTypeSchema).default("all"),
  /** Screens it explains, as routes (/app/sales/new, /app/customers/[id], /login). */
  screens: z.array(z.string().regex(/^\/[A-Za-z0-9\-[\]/]*$/, "a route such as /app/sales/new")).min(1),
  /** How people ask about it, in their own words: at least three, including plain and Pidgin-flavoured ones. */
  asks: z.array(z.string().min(3).max(160)).min(3),
  related: z.array(z.string()).default([]),
});

export type HelpArticleMeta = z.infer<typeof helpArticleMetaSchema>;
export type HelpArticle = HelpArticleMeta & { body: string; file: string };
