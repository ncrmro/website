import { betterAuth, type BetterAuthOptions } from "better-auth";
import { jwt } from "better-auth/plugins/jwt";
import { mcp, requireMcpAuth } from "@better-auth/mcp";
import { ALLOWED_EMAIL } from "../lib/auth.ts";

export const issuerPath = "/api/mcp-auth";
export const scopes = [
  "posts:read",
  "posts:edit",
  "posts:publish",
  "offline_access",
];
export function websiteAuth(
  origin: string,
  database: BetterAuthOptions["database"],
  secret: string,
  google: { clientId: string; clientSecret: string },
) {
  return betterAuth({
    appName: "NCRMRO",
    baseURL: origin,
    basePath: issuerPath,
    database,
    secret,
    advanced: { cookiePrefix: "website-mcp" },
    socialProviders: { google },
    databaseHooks: {
      user: {
        create: {
          before: async (user) =>
            user.emailVerified && user.email.toLowerCase() === ALLOWED_EMAIL
              ? { data: user }
              : false,
        },
      },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource: origin + "/mcp",
        scopes,
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: scopes,
        accessTokenExpiresIn: 900,
        loginPage: "/connect/login",
        consentPage: "/connect/consent",
      }),
    ],
  });
}

export type WebsiteAuth = ReturnType<typeof websiteAuth>;

/** Verify the resource-bound access token, then recheck the owner's current grant. */
export function protectPosts(
  auth: WebsiteAuth,
  origin: string,
  handle: (request: Request, scopes: Set<string>) => Promise<Response>,
) {
  return requireMcpAuth(
    auth,
    async (request, claims) => {
      const clientId = claims.azp;
      const denied = () =>
        new Response("No active owner grant.", { status: 403 });
      if (
        typeof claims.sub !== "string" ||
        typeof clientId !== "string" ||
        typeof claims.scope !== "string"
      )
        return denied();
      const { adapter, internalAdapter } = await auth.$context;
      const user = await internalAdapter.findUserById(claims.sub);
      if (!user?.emailVerified || user.email.toLowerCase() !== ALLOWED_EMAIL)
        return denied();
      const client = await adapter.findOne<{ disabled: boolean }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: clientId }],
      });
      if (!client || client.disabled) return denied();
      const consent = await adapter.findOne<{ scopes: string[] }>({
        model: "oauthConsent",
        where: [
          { field: "clientId", value: clientId },
          { field: "userId", value: user.id },
        ],
      });
      if (!consent) return denied();
      const granted = new Set(
        claims.scope
          .split(" ")
          .filter((scope) => consent.scopes.includes(scope)),
      );
      if (
        !["posts:read", "posts:edit", "posts:publish"].some((scope) =>
          granted.has(scope),
        )
      )
        return denied();
      return handle(request, granted);
    },
    { resource: origin + "/mcp", challengeScopes: scopes },
  );
}
