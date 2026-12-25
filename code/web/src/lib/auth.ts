import { betterAuth, type BetterAuthOptions } from "better-auth";
import { jwt } from "better-auth/plugins/jwt";
import { mcp } from "@better-auth/mcp";
export const ALLOWED_EMAIL = "ncrmro@gmail.com";

export const issuerPath = "/api/auth";
export const ALL_SCOPES = [
  "posts:read",
  "posts:edit",
  "posts:publish",
  "research:read",
  "research:edit",
  "research:publish",
] as const;
export const scopes = [...ALL_SCOPES, "offline_access"];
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
    onAPIError: { errorURL: origin + "/connect/error" },
    database,
    secret,
    advanced: { cookiePrefix: "website-mcp" },
    socialProviders: { google },
    databaseHooks: {
      user: {
        create: {
          before: async (user) =>
            user.emailVerified ? { data: user } : false,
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

export async function getVerifiedSession(auth: WebsiteAuth, headers: Headers) {
  const session = await auth.api.getSession({ headers });
  return session?.user.emailVerified === true ? session : null;
}

export async function hasAuthenticatedSession(auth: WebsiteAuth, headers: Headers) {
  return (await getVerifiedSession(auth, headers)) !== null;
}

export async function hasOwnerSession(auth: WebsiteAuth, headers: Headers) {
  const session = await getVerifiedSession(auth, headers);
  return session !== null && session.user.email.toLowerCase() === ALLOWED_EMAIL;
}
