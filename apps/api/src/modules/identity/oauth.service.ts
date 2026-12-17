import { Inject, Injectable } from "@nestjs/common";
import type { AppEnv } from "@bizora/config/env";
import { publicWebOrigin } from "@bizora/config/env";
import { ApiError } from "../../common/errors.js";
import { APP_ENV } from "../../tokens.js";
import * as client from "openid-client";
import { InvitationService } from "../rbac/invitation.service.js";
import type { AuthMeta, AuthPayload } from "./identity.service.js";
import { IdentityService } from "./identity.service.js";
import { sealOauthTransaction, type OauthIntent, type OauthProviderName, type OauthTransaction } from "./oauth-cookie.js";
import { safeReturnTo } from "./return-to.js";

export type OauthProfile = {
  provider: OauthProviderName;
  subject: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
};

const providers = ["google"] as const;

export function isOauthProvider(value: string): value is OauthProviderName {
  return providers.includes(value as OauthProviderName);
}

@Injectable()
export class OauthService {
  private readonly configurations = new Map<OauthProviderName, client.Configuration>();

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(InvitationService) private readonly invitations: InvitationService,
  ) {}

  enabled() {
    return {
      google: Boolean(this.env.GOOGLE_OAUTH_CLIENT_ID && this.env.GOOGLE_OAUTH_CLIENT_SECRET),
    };
  }

  async begin(input: {
    provider: OauthProviderName;
    returnTo: unknown;
    intent: OauthIntent;
    inviteToken?: string;
    userId?: string;
  }): Promise<{ location: string; sealed: string }> {
    const returnTo = safeReturnTo(input.returnTo);
    const { location, state, nonce, codeVerifier } = await this.authorize(input.provider, this.redirectUri(input.provider));
    return {
      location,
      sealed: sealOauthTransaction(
        {
          provider: input.provider,
          state,
          nonce,
          codeVerifier,
          returnTo,
          intent: input.intent,
          ...(input.inviteToken ? { inviteToken: input.inviteToken } : {}),
          ...(input.userId ? { userId: input.userId } : {}),
        },
        this.env.JWT_SECRET,
      ),
    };
  }

  /** A Google sign-in address with PKCE; also used by the Admin portal with its own return address (ADR-037). */
  async authorize(provider: OauthProviderName, redirectUri: string, extra: Record<string, string> = {}) {
    const config = await this.configuration(provider);
    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: "openid email profile",
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: "S256",
      state,
      nonce,
      ...extra,
    });
    return { location: url.href, state, nonce, codeVerifier };
  }

  async finish(transaction: OauthTransaction, currentUrl: URL, meta: AuthMeta): Promise<{ session: AuthPayload | null; location: string }> {
    const profile = await this.profile(transaction, currentUrl);
    if (transaction.intent === "link") {
      if (!transaction.userId) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
      await this.identity.linkIdentity(transaction.userId, profile, meta);
      const joiner = transaction.returnTo.includes("?") ? "&" : "?";
      return { session: null, location: `${transaction.returnTo}${joiner}linked=${profile.provider}` };
    }
    if (transaction.intent === "invite") {
      if (!transaction.inviteToken) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
      const user = await this.invitations.acceptWithProvider(transaction.inviteToken, profile, meta.correlationId);
      const session = await this.identity.establishSession(user, meta, profile.provider);
      return { session, location: session.needsOrganizationSetup ? "/setup" : session.needsWorkspaceSelection ? "/select-workspace" : "/app" };
    }
    try {
      const user = await this.identity.resolveOauthUser(profile, meta);
      const session = await this.identity.establishSession(user, meta, profile.provider);
      // A person without a business who came for My Books or a group goes there, not to business setup (ADR-113).
      if (session.needsOrganizationSetup) return { session, location: personalHome(session.signupIntent, transaction.returnTo) ?? "/setup" };
      if (session.needsWorkspaceSelection) return { session, location: "/select-workspace" };
      return { session, location: transaction.returnTo };
    } catch (error) {
      if (error instanceof ApiError && error.code === "OAUTH_LINK_REQUIRED") throw error;
      throw error;
    }
  }

  /** Checks Google's answer (state, nonce, PKCE, signature) and returns who signed in. */
  async profile(transaction: Pick<OauthTransaction, "provider" | "state" | "nonce" | "codeVerifier">, currentUrl: URL): Promise<OauthProfile> {
    const config = await this.configuration(transaction.provider);
    let tokens: client.TokenEndpointResponseHelpers;
    try {
      const granted = await client.authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: transaction.codeVerifier,
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
      });
      tokens = granted;
    } catch {
      throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
    }
    const claims = tokens.claims() as { sub?: string; iss?: string; [key: string]: unknown } | undefined;
    if (!claims?.sub || !claims.iss) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
    const email = emailFrom(claims);
    if (!email) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
    const name = typeof claims.name === "string" ? claims.name.trim().slice(0, 120) : "";
    const preferred = typeof claims.preferred_username === "string" ? claims.preferred_username.trim().slice(0, 120) : "";
    return {
      provider: transaction.provider,
      subject: claims.sub,
      email,
      emailVerified: claims.email_verified === true,
      displayName: name || preferred || email.split("@")[0] || "Member",
    };
  }

  private redirectUri(provider: OauthProviderName): string {
    return `${publicWebOrigin(this.env)}/api/v1/auth/oauth/${provider}/callback`;
  }

  private async configuration(provider: OauthProviderName): Promise<client.Configuration> {
    const cached = this.configurations.get(provider);
    if (cached) return cached;
    const settings = providerCredentials(this.env, provider);
    const clientId = settings.clientId;
    const clientSecret = settings.clientSecret;
    if (!clientId || !clientSecret) {
      throw new ApiError("OAUTH_DISABLED", "That sign-in method is not available.", 404);
    }
    const issuer = new URL(settings.issuer);
    const config = await client.discovery(issuer, clientId, undefined, client.ClientSecretPost(clientSecret), {
      ...(issuer.protocol === "http:" ? { execute: [client.allowInsecureRequests] } : {}),
    });
    this.configurations.set(provider, config);
    return config;
  }
}

const providerSettings = {
  google: (env: AppEnv) => ({
    clientId: env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    issuer: env.GOOGLE_OAUTH_ISSUER ?? "https://accounts.google.com",
  }),
} satisfies Record<OauthProviderName, (env: AppEnv) => { clientId?: string; clientSecret?: string; issuer: string }>;

function providerCredentials(env: AppEnv, provider: OauthProviderName) {
  return providerSettings[provider](env);
}

function emailFrom(claims: { [key: string]: unknown }): string {
  if (typeof claims.email === "string" && claims.email.includes("@")) return claims.email.toLowerCase();
  return "";
}

/** Where a person without a business lands: My Books when they signed up for it or started from it. */
export function personalHome(intent: string | null | undefined, returnTo: string): string | null {
  if (intent === "my_books" || intent === "groups") return "/me";
  return returnTo === "/me" || returnTo.startsWith("/me/") ? returnTo : null;
}
