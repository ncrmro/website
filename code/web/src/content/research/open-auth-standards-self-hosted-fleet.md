---
title: "Open Authentication and Privileged-Access Standards for Self-Hosted Fleets"
description: "A vendor-agnostic standards breakdown—OAuth 2.0, PKCE, OIDC, WebAuthn, RFC 8252, OpenBao direct callback, RFC 8628, and CIBA—comparing Kanidm + OpenBao with Okta and Rippling for desktop, phone-over-SSH, and home NAS workflows."
abstract: "Self-hosted infrastructure platforms face a sharp usability split: an engineer managing servers from a desktop or phone over SSH needs short-lived privileged access without copying bearer tokens through clipboards, while a household NAS user needs browser-based passkey onboarding with zero CLI and no cloud dependency. Conducted as part of the ks.systems open architecture research program (RQ-0207), this paper maps eight open authentication and privileged-access standards—OAuth 2.0, PKCE (S256), OpenID Connect (OIDC), WebAuthn/Passkeys, RFC 8252 loopback callbacks, OpenBao server-side direct callback, RFC 8628 Device Authorization Grant, and CIBA—to their target workflows, trust boundaries, and failure modes. Comparing upstream tagged source for Kanidm v1.12.0 and OpenBao v2.7.3 against public Okta and Rippling documentation, we find that Keystone should keep its self-hosted Kanidm + OpenBao stack, preserve RFC 8252 loopback on desktop, pilot a dedicated OpenBao direct-callback role with browser confirmation for remote SSH (rather than depending on Kanidm's dev-gated RFC 8628 endpoint), enforce separate least-privilege elevation with denial tests, and treat offline LAN NAS passkey HTTPS trust as an explicit physical acceptance gate."
rq_id: "RQ-0207"
status: "concluded"
publish_date: 2026-12-25
published: true
data_boundary: "sanitized-external-ok"
repo_url: "https://github.com/keystone-systems/os"
tags:
  - authentication
  - oidc
  - passkeys
  - openbao
  - kanidm
  - ks-systems
  - security
authors:
  - name: "Nicholas Romero"
    role: "Lead Researcher / Principal Investigator"
    affiliation: "ks.systems / ncrmro.com"
    credit:
      - "Conceptualization"
      - "Methodology"
      - "Investigation"
      - "Writing – Original Draft"
ai_assistance:
  - agent: "Antigravity / T3 Code"
    model: "gemini-4-neon"
    role: "Standards Synthesis, Upstream Source Verification & Manuscript Drafting"
    notes: "Synthesized RQ-0207 from primary RFC/W3C/OpenID specifications and upstream Kanidm v1.12.0 / OpenBao v2.7.3 tagged source, and incorporated two-model adversarial review critiques (GPT-6.3 Astra and Claude Fable 5.2) under lead researcher supervision."
---

> **Looking for the plain-English product version?** Read [How you sign in to a Keystone home server](https://ks.systems/posts/how-you-sign-in-to-a-keystone-home-server/) on `ks.systems`. This companion write-up covers the underlying open standards, upstream source verification, revocation boundaries, and commercial platform comparison (`RQ-0207`).

## 1. The Problem: Two Users, Four Workflows, One Self-Hosted Stack

[Keystone](https://ks.systems) serves two very different users on one shared platform (see [Keystone OS primary personas](https://github.com/keystone-systems/os/blob/main/docs/personas.md)):

1. **A fleet operator** managing multiple Linux hosts from a desktop or from a phone over SSH, who needs short-lived secrets and signed host updates without pasting privileged bearer tokens through a mobile clipboard.
2. **A home NAS user** setting up a 2-bay storage appliance from a phone or laptop browser with zero terminal commands, no hardware security key, and no dependency on a vendor cloud.

A common mistake is treating "login" as one mechanism. In practice, four distinct workflows collide: local desktop CLIs, remote SSH shells (especially from a phone), browser-only local appliances, and high-risk administrative approvals. Copying a bearer token out of a web UI into an SSH prompt works around broken localhost redirects, but it puts a privileged credential in clipboards, breaks across terminal formatting, and often leaves one broad administrator session holding every permission at once.

*Terms used below.* **Kanidm** is a self-hosted identity provider (IdP) that authenticates humans and emits group claims. **OpenBao** is a self-hosted secrets broker (Vault fork) that validates those claims and issues short-lived tokens and SSH certificates. **OIDC (OpenID Connect)** lets an IdP tell a relying party who signed in. **Passkeys (WebAuthn)** are origin-bound public-key credentials held by a phone, laptop, or security key. **JIT (just-in-time)** access issues narrow, short-lived credentials for a specific task rather than standing administrator sessions.

## 2. Vendor-Agnostic Standards Matrix

Every major identity platform—self-hosted or commercial—builds on the same small set of open standards plus a few broker-specific patterns:

| Standard / Pattern | Layer | Target Workflow | Trust Boundary | Primary Threats & Mitigations |
|---|---|---|---|---|
| **WebAuthn / Passkeys** ([W3C WebAuthn](https://www.w3.org/TR/webauthn-2/)) | Authentication factor | Desktop, mobile browser, NAS onboarding | Authenticator ↔ Relying Party origin | **Mitigates:** credential phishing and replay via origin-bound keys. **Limits:** does not prove general device compliance or protect downstream bearer tokens once minted; hybrid QR cross-device flows may require an internet relay. |
| **OAuth 2.0 + PKCE (`S256`)** ([RFC 6749](https://www.rfc-editor.org/rfc/rfc6749), [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636), [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)) | Delegated authorization | Native CLIs, SPAs, mobile apps | Client ↔ Authorization Server | **Mitigates:** authorization-code interception by binding code redemption to a one-time code verifier held by the originating client. |
| **OpenID Connect (OIDC)** ([OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html)) | Identity federation | Human SSO into OpenBao, Forgejo, Grafana, NAS apps | IdP ↔ Relying Party | **Mitigates:** claim spoofing by validating issuer, audience, signature, expiry, and nonce before mapping claims to local roles. |
| **RFC 8252 Loopback Callback** ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html)) | Local native callback | Desktop CLI where browser and CLI share loopback | Loopback listener ↔ External browser | **Limits:** fails when the browser runs on a phone and the CLI runs on a remote SSH host (unless port-forwarded via `ssh -L`). |
| **Server-Side Direct Callback** ([OpenBao v2.7.3](https://github.com/openbao/openbao/blob/v2.7.3/internal/builtin/credential/jwt/path_oidc.go)) | OpenBao broker feature | Phone-over-SSH / remote CLI | CLI ↔ OpenBao ↔ Browser ↔ IdP | **Mitigates:** clipboard token exposure via private client nonce, polling, and a confirmation page showing requester IP and role name (`oidc_disable_confirmation=false`). **Limits:** the confirmation page shows only IP and role (not a verified host label or command), and the remote host still receives a bearer token in memory. |
| **RFC 8628 Device Authorization Grant** ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html)) | Constrained-device grant | TVs, appliances, browserless CLIs | Device ↔ IdP ↔ Secondary browser | **Threat:** authorization phishing (tricking a user into approving an attacker's short code on the real IdP). **Upstream status:** gated behind `#[cfg(feature = "dev-oauth2-device-flow")]` in [Kanidm v1.12.0](https://github.com/kanidm/kanidm/blob/v1.12.0/server/core/src/https/oauth2.rs). |
| **CIBA** ([OpenID CIBA Core](https://openid.net/specs/openid-client-initiated-backchannel-authentication-core-1_0.html)) | Out-of-band push auth | High-risk administrative approvals | Relying Party ↔ IdP ↔ Mobile Authenticator | **Limits:** standard CIBA approves an authentication request with a binding message, not a cryptographic deployment digest. High-risk host changes still need verifiable binding to the exact signed operation. |
| **JIT Credential Brokering** | Architectural pattern | Secret writes, SSH CA signing, policy admin | Broker ↔ Target Resource | **Mitigates:** broad standing admin sessions—only when routine defaults are narrow and elevated roles enforce separate eligibility with denial tests. |

## 3. What Upstream Source Actually Supports Today

Reading tagged upstream source prevents building an architecture on assumptions:

1. **OpenBao `v2.7.3` direct callback (`path_oidc.go`, `path_role.go`, `cli.go`):** Server-side direct callback is implemented today (`callback_mode=direct` on the OIDC role, `callbackmode=direct` in the CLI), with a private client nonce, polling endpoint, and browser confirmation page (`oidc_disable_confirmation` defaults to `false`). However, the confirmation page renders only two values—the requester IP and role name—and switching an existing shared role to direct mode would break desktop loopback login. A safe rollout requires a **dedicated remote-login role**, preserving the desktop loopback role and verifying that the ingress proxy forwards a meaningful requester IP.
2. **Kanidm `v1.12.0` device flow (`oauth2.rs`):** The RFC 8628 device-authorization routes are conditionally compiled behind `#[cfg(feature = "dev-oauth2-device-flow")]` (lines 40, 43, 766, and 856). Production self-hosted deployments should not depend on that grant until upstream stabilizes it and the deployed binary's compiled features are verified.
3. **Offline LAN passkeys remain an open acceptance gate:** WebAuthn requires a trusted HTTPS origin, and a passkey is bound to its WebAuthn Relying Party ID (RP ID)—multiple subdomains under one registrable domain can share an eligible RP ID, whereas distinct origins such as a `.local` name and a public domain cannot. Meanwhile, QR-based cross-device passkey flows normally rely on an internet relay. For a home NAS that promises offline/LAN verification, platform-passkey onboarding, first-use HTTPS trust, and lost-authenticator recovery must be verified with the WAN unplugged before shipping.

## 4. Comparing Kanidm + OpenBao with Okta and Rippling

Commercial enterprise platforms are useful architectural benchmarks even when a sovereign self-hosted stack cannot adopt a SaaS control plane:

| Capability | Self-Hosted (`Kanidm v1.12.0` + `OpenBao v2.7.3` source) | Okta (Workforce + FastPass + Privileged Access) | Rippling (IAM + MDM) |
|---|---|---|---|
| **OIDC SSO & Phishing-Resistant Auth** | Documented (`Kanidm` OIDC + passkeys) | Documented (OIDC/SAML, FastPass and FIDO2/WebAuthn as distinct options) | Public product pages describe IAM and device controls; protocol specifics not established |
| **Remote CLI Direct Callback** | Implemented in upstream `OpenBao v2.7.3` source (config & confirmation UX untested) | OpenBao owns direct callback; tenant interoperability untested | Native OpenBao interoperability not established |
| **RFC 8628 Device Grant** | Conditionally compiled under `dev-oauth2-device-flow` in `Kanidm v1.12.0` | Separate Okta OAuth grant docs required (unverified in this study) | Not established from public product pages |
| **Out-of-Band Approvals (CIBA)** | Not implemented; host actions use signed plans + `privilegedApproval` | Documented transactional CIBA support | Not established from public product pages |
| **Privileged Access (PAM / SSH CA)** | Observed (`OpenBao` KV v2 + SSH CA + Transit KMS) | Documented (Okta Privileged Access: credential checkout, SSH/RDP recording) | Native SSH CA / OpenBao integration not established |
| **Lifecycle & Device Trust** | Partial (NixOS + TPM2/LUKS2 + Secure Boot; manual lifecycle) | Device assurance + automated lifecycle workflows | Documented HR-driven onboarding, role changes, offboarding, and MDM posture |
| **Offline / Sovereign LAN Operation** | Design requirement (offline NAS passkey trust pending test) | Unsupported (SaaS control plane) | Unsupported (SaaS control plane) |

The takeaway is not to replace Kanidm or OpenBao with SaaS—doing so would break Keystone's sovereign, offline-capable design—but to borrow **Okta's** clean separation between phishing-resistant authentication, device assurance, and privileged access, and **Rippling's** lifecycle-driven onboarding and offboarding model (applied equally to human operators and resident agents). Because the boundary is standard OIDC, an enterprise deployment can still plug in an external IdP like Okta, provided it revalidates issuer, audience, subject stability, claims, redirects, and revocation behavior.

## 5. Revocation Boundaries: Why "Sign Out" Is Never One Switch

Signing out of an identity provider does not automatically revoke downstream credentials minted from an earlier login. Each layer has its own lifecycle:

| Layer | Revocation Effect | Remaining Exposure |
|---|---|---|
| **IdP (Kanidm / Okta)** | Ends the selected browser SSO session per provider rules. | Other browser sessions, refresh grants, broker tokens, and active SSH shells remain unaffected. |
| **Secrets Broker (OpenBao)** | Revokes the broker token and dependent non-orphan child tokens/leases (confirmed by direct HTTP 204 cleanup). | Orphan credentials, copied static secrets, already-issued SSH certificates, and caller-managed tokens survive until their own expiry or revocation. |
| **Host SSH / SSH CA** | Expiry or host revocation blocks future logins where enforced. | Active SSH connections, multiplexed channels, and already-started processes continue until terminated. |
| **Downstream APIs (GitHub, Cloudflare, etc.)** | Follows each provider's documented token revocation rules. | Never assume revoking a parent revokes child tokens (or vice versa); verify per integration. |

## 6. Recommended Layered Architecture

Keystone separates host-layer trust (documented in Keystone OS: [TPM 2.0 & Secure Boot](https://github.com/keystone-systems/os/blob/main/docs/os/tpm-enrollment.md) and [hardware-backed remote administration](https://github.com/keystone-systems/os/blob/main/docs/os/remote-administration.md)) from cluster-layer identity and secrets (see [Keystone Software](https://ks.systems/software/); full Services documentation is not yet public):

1. **Desktop CLI:** Keep OIDC Authorization Code + PKCE (`S256`) with RFC 8252 loopback callbacks.
2. **Remote SSH / Phone:** Pilot a dedicated OpenBao direct-callback role (`callback_mode=direct`, `oidc_disable_confirmation=false`) with CLI `callbackmode=direct`, preserving desktop loopback and verifying ingress requester-IP display, negative/expiry cases, and HTTP 204 cleanup.
3. **Least-Privilege Elevation:** Make routine secret access the narrow default and enforce separately authorized, time-limited elevation for SSH CA signing and vault policy edits with automated denial tests—keeping routine GitOps edits free of hardware-key touches.
4. **High-Risk Approvals & NAS Onboarding:** Extend Keystone OS's existing signed deployment plans and `keystone.security.privilegedApproval` catalog rather than running CIBA beside them, and validate offline LAN NAS HTTPS trust, stable WebAuthn relying-party identity, and lost-authenticator recovery on physical hardware before shipping.
