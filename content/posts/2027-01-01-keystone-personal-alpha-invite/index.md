---
title: "Keystone Personal Alpha: ks CLI, Custom UKI Installers, and Our Q1 Launch Ladder"
description: "An open founder invite to test Keystone OS before the 2-Bay Home Server pilot, how Keystone, Quiescent, and Foundry fit together, and our Q1 roadmap through KS iOS, KS NAS, KS Offsite, and KS Home."
publish_date: 2027-01-01
tags:
  - technical
  - keystone
  - nixos
  - security
  - yubikey
  - foundry
  - quiescent
kind: post
publish_at: null
canonical: https://ncrmro.com/posts/keystone-personal-alpha-invite/
syndication: []
slug: keystone-personal-alpha-invite
headerImage: null
id: c9f1e4a2-7b3d-4c8e-9a1b-5f6e7d8c9a0b
mkt_id: MKT-086
createdAt: 2027-01-01
---

Over the last year I have been building three open-source pieces that solve different halves of the same problem—owning your own hardware, memory, and automation without giving up modern ergonomics:

- **[Keystone (`ks.systems`)](https://ks.systems/)** — Declarative NixOS infrastructure and home servers with encrypted ZFS storage, Secure Boot, TPM 2.0 auto-unlock, and hardware-backed operator keys.
- **[Quiescent](https://github.com/ncrmro/quiescent)** — Local-first Markdown knowledge graph, Astro wiki, and fail-closed agent API (powering this site's [`.md` routes and `/onto.json`](/onto.json)).
- **[Foundry](https://github.com/ncrmro/foundry)** — Durable, async software factory on Forgejo Actions and RustFS where issues hold context, PRs hold review, and every run leaves plain `ATIF-v1.8` evidence.

Each project is usable on its own. Together, they are the stack I run every day—and over this quarter (Q1 2027), we are rolling Keystone out in four deliberate, gate-verified waves.

---

## The Q1 2027 Launch Ladder

1. **Wave 1 — KS OS Personal Alpha (Now, Pre-NAS):**
   Before we open hardware allocations for the 2-Bay Home Server, we are inviting technical builders and self-hosters to test **Keystone OS** on spare hardware or VMs using the `ks` CLI and custom installer images.
2. **Wave 2 — KS NAS (2-Bay Home Server) + KS iOS Pilot Announcement (Mid-January Gate):**
   Our sole binding near-term hardware gate is proving four end-to-end steps on physical 2-Bay pilot hardware: pair an iPhone over home Wi-Fi with zero cloud account, back up photos to encrypted mirrored ZFS storage, restore a photo and verify its checksum byte-for-byte, and assemble a private draft Trip Story. Public orders stay closed until physical restore verification passes—you can [join the 2-Bay pilot waitlist](https://ks.systems/#waitlist) today.
3. **Wave 3 — KS Offsite (Post-Pilot, Q1):**
   Mirrored drives protect against a single drive failing, not fire, theft, or flood. **KS Offsite** adds optional, zero-knowledge client-side encrypted off-site backups and a versioned declarative config vault so whole-box replacement is "plug in a new box, enter your recovery key, restore setup and photos." The 2-Bay NAS will always work 100% locally with zero subscription, and bring-your-own off-site targets use the exact same open encrypted format.
4. **Wave 4 — KS Home (Post-Pilot, Q1):**
   A local-first living-environment and home-automation layer built atop the same Keystone appliance—combining deterministic local Home Assistant control with plant sensing and fail-safe routines that keep working when your internet is down.

---

## Joining the KS OS Personal Alpha

If you have a spare x86_64 machine (mini-PC, NUC, OptiPlex) or a KVM/QEMU VM and want to pilot Keystone OS ahead of the NAS launch, there are two tracks: what runs **today**, and the **Homebrew `ks` CLI + parameterized UKI installer** track we are piloting right now.

### What works today (Spare hardware or VM)

Today's release-candidate flow lives in [keystone-systems/os](https://github.com/keystone-systems/os) and [ks.systems/docs/self-host/](https://ks.systems/docs/self-host/):

- **From your own `keystone-config` flake (recommended on `main`):**

  ```bash
  mkdir -p "$HOME/repos/$USER"
  nix flake new -t github:keystone-systems/os "$HOME/repos/$USER/ks-config"
  cd "$HOME/repos/$USER/ks-config"
  # Add your SSH public key to admin.sshKeys in flake.nix, then build your key-authorized ISO:
  nix build .#iso
  ```

  On `main`, the installer has no hardcoded default password: building `.#iso` bakes your `admin.sshKeys` into the live environment, and the generic onboarding image generates a unique per-boot one-time `ks-bootstrap` password on the target console.

- **Without local Nix (Docker quickstart for `v0.13.0-rc.2`):**
  Follow the step-by-step guide at [ks.systems/docs/self-host/](https://ks.systems/docs/self-host/). Treat `v0.13.0-rc.2` strictly as a spare-hardware/VM testing release.

### Active Alpha Pilot: Installing `ks` via Homebrew & Building Custom UKI Installer Images

Most people evaluating Keystone from a MacBook or non-Nix laptop do not want to install Nix first just to prepare an installer image or manage a host. Because the `ks` CLI (`packages/ks/ks_cli/`) is already **stdlib-only Python**, we are piloting two workflow upgrades for alpha testers:

1. **Homebrew distribution for `ks` CLI (pilot in progress):**
   Packaging the stdlib-only `ks` CLI into a dedicated `keystone-systems/tap` Homebrew tap so macOS and Linux users can install it without Nix:

   ```bash
   # Target alpha pilot command (tap packaging tracked in keystone-systems/os)
   brew install keystone-systems/tap/ks
   ```

2. **Parameterized UKI installer image builder (pilot in progress):**
   Instead of maintaining separate hand-rolled installer ISOs for every environment, we are piloting a single composable **Unified Kernel Image (UKI)** installer builder driven from `ks` so you can easily build advanced installer images tailored to your network and trust model:

   - **YubiKey / FIDO2 unlock:** Gate installer access or LUKS enrollment with a hardware security key rather than a typed passphrase.
   - **Install-only Avahi (`_keystone._tcp`):** Advertise the installer on your local LAN for zero-IP discovery during setup, automatically stripped from the installed system.
   - **Baked-in SSH authorized keys:** Authorize your operator keypair at build time with zero password logins.
   - **Custom root / TLS certificates:** Embed your fleet or contributor Root CA (like [our published contributor root bundle](https://ks.systems/.well-known/root-ca.pem)) so bootstrap verification works cleanly on air-gapped or local-CA networks.
   - **Install-only Tailscale auth key:** Pass an ephemeral, tagged Tailscale key for headless remote installation behind NAT—strictly scoped to the live installer and never persisted to the installed root.

> **Honest status note:** Today, `ks/os` builds an ISO (`nix build .#iso` / `./bin/build-iso --ssh-key ...`) with baked-in SSH keys and install-only Avahi (`_keystone._tcp`). The Homebrew tap and the parameterized UKI installer subcommand (YubiKey unlock, custom certs, ephemeral Tailscale auth key) are the active personal-alpha pilot track—we will update this post with verified commands as soon as each piece passes release-gate tests.

---

## Companion Research & Where to Follow Along

If you want the technical evidence behind the product posts on `ks.systems`:

- **Authentication & Passkeys:** [Open Authentication and Privileged-Access Standards for Self-Hosted Fleets](/research/open-auth-standards-self-hosted-fleet/) (companion to [How you sign in to a Keystone home server](https://ks.systems/posts/how-you-sign-in-to-a-keystone-home-server/)).
- **Enclosure Airflow & Quiet Hardware:** [Automated Headless OpenFOAM CFD for Generatively Designed 3D-Printed Enclosures](/research/openfoam-cfd-enclosure-fans/) (companion to [Hardware you forget is running](https://ks.systems/posts/hardware-you-forget-is-running/)).
- **Foundry & Admission Control:** [Budget-Aware Agent Orchestration](/research/budget-aware-agent-orchestration/).

### How to join

- **Want to pilot KS OS, `ks` CLI, or custom UKI installer images?** Open an issue or drop your hardware profile in [keystone-systems/os](https://github.com/keystone-systems/os/issues) or reach out directly.
- **Want the turnkey 2-Bay Home Server when physical restore testing signs off?** [Join the 2-Bay Pilot Waitlist](https://ks.systems/#waitlist).
