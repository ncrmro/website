---
title: Hardware-Rooted Four-Layer Trust for ZFS Native Encryption, LUKS2 Credstores, and Multi-Site TPM Quorum Unlock
slug: zfs-luks-hardware-key-tpm-quorum-unlock
description: Working paper specifying a four-layer trust model separating offline FIDO2/recovery roots, TPM 2.0 PCR-bound LUKS2 credstores for ZFS native encryption, chip-bound tailnet identities, and zone-split multi-site quorum unlocking.
abstract: "Self-hosted fleets and home NAS appliances face a recurring tension between unattended reboot availability and physical theft resistance. Binding disk encryption solely to a local TPM 2.0 protects against offline drive theft while leaving whole-box burglary exposed and tying recovery to a single motherboard. This working paper defines a four-layer hardware-rooted architecture across NixOS and Kubernetes: (L0) an offline FIDO2 hardware key and human recovery root that survives motherboard and site loss, (L1) Secure Boot plus TPM 2.0 PCR-bound LUKS2 credstore zvols that unlock ZFS native encryption wrapping keys and immediately detach, (L2) TPM chip-bound tailnet node state preventing disk-image identity cloning, and (L3) continuous TPM attestation paired with zone- and steward-constrained k-of-n quorum unlocking across home and trusted off-site family locations. We document the threat matrix, the availability-versus-burglary quorum trade-off, and open verification steps for BIOS update re-enrollment and zero-CLI appliance onboarding."
rq_id: RQ-0253
status: working-paper
publish_date: 2027-01-01
published: true
tags:
  - zfs
  - luks
  - tpm2
  - encryption
  - nixos
  - openbao
  - home-lab
pdf: null
repo_url: null
authors:
  - name: Nicholas Romero
    role: Lead Researcher
    affiliation: ncrmro.com
    credit: []
ai_assistance:
  - agent: Coding and research agents
    model: Frontier coding models
    role: Architecture synthesis, threat-model structuring, and public-edition sanitization
headerImage: null
data_boundary: sanitized-external-ok
history_mode: git+frontmatter
source_revision: RQ-0253@2b485350a9e4
amendments: []
id: ca63e5e8-fcec-4a7f-a577-f4eb50c10034
createdAt: 2027-01-01
---
# Hardware-Rooted Four-Layer Trust for ZFS Native Encryption, LUKS2 Credstores, and Multi-Site TPM Quorum Unlock

> **Status:** Working paper (`RQ-0253`). Multi-site hardware quorum prototype and live reboot soak tests are in progress; all claims below separate verified host mechanisms from proposed multi-site quorum contracts.

## Summary

A sovereign personal fleet or home NAS needs unattended recovery after routine power cuts without trusting a single motherboard TPM with total custody of family photos, secrets, or off-site backups. We compose hardware-rooted trust in four strict layers:

1. **L0 — Offline Human Root:** A physical FIDO2 hardware key and printed offline recovery credential independent of any TPM or running vault. Survives motherboard failure, firmware changes, and total site loss.
2. **L1 — Local Boot & Disk (`rpool/credstore` → `<pool>/crypt`):** UEFI Secure Boot paired with TPM 2.0 PCR-bound LUKS2 unlocks a small `credstore` ZFS volume (zvol), loads the raw ZFS native encryption wrapping key for `<pool>/crypt`, and immediately unmounts and detaches the LUKS container.
3. **L2 — Node Network Identity:** Tailnet daemon state is encrypted to the physical TPM chip (`tailscaled --encrypt-state`), preventing a stolen disk image or snapshot from impersonating the host on the private mesh.
4. **L3 — Fleet Secrets & Multi-Site Quorum:** OpenBao Raft vault and signing keys are unsealed by a `k`-of-`n` threshold across attested peers distributed by physical `zone` and `steward` (home server plus a trusted off-site family node, explicitly excluding untrusted cloud relays).

## Trust Boundaries by Layer

| Layer                            | Protected Asset                                                           | Unlock / Trust Anchor                                                     | Failure / Theft Blast Radius                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **L0 — Offline Human Root**      | Master recovery keys, bootstrap escrow, ZFS/LUKS break-glass passphrases  | Physical FIDO2 key + offline recovery kit                                 | Zero network attack surface; survives motherboard/TPM failure and site loss                                     |
| **L1 — Local Boot & Disk**       | LUKS2 root, `credstore` zvol, ZFS native encryption keys (`<pool>/crypt`) | Secure Boot + TPM 2.0 PCR binding (`1+7` essential or `0+1+2+7` hardened) | Stolen drive without motherboard/TPM stays encrypted; firmware tamper alters PCRs and blocks auto-unlock        |
| **L2 — Node Network Identity**   | Private mesh key and node identity                                        | TPM chip-bound state encryption                                           | Cloned disk image cannot join the private tailnet                                                               |
| **L3 — Fleet Secrets & Signing** | Secret vault, internal PKI CA, artifact signing keys                      | Zone-split `k`-of-`n` attested TPM peer quorum                            | Single stolen host holds at most one share and cannot unseal off-quorum; survives unattended single-node reboot |

## Why Native ZFS Encryption + LUKS2 Credstore

Full-disk LUKS underneath an unencrypted ZFS pool protects powered-off drives, but once unlocked ZFS sees plaintext and cannot send encrypted incremental streams to an untrusted off-site receiver. By placing data under a native-encrypted ZFS root (`<pool>/crypt`) whose key lives inside a small LUKS2 zvol (`<pool>/credstore`), hosts get:

- **Unattended measured boot** via TPM 2.0 PCR unlock with FIDO2/recovery fallback,
- **Keyless off-site replication** via `zfs send -w` (`zrepl` `send.encrypted = true`), where the remote receiver stores and scrubs ciphertext without ever holding the unlocking key, and
- **Clean separation of streams**, keeping `rpool/credstore` (protected by inner LUKS2) on its own raw stream while requiring independent human key escrow for every pool.

## Threat Matrix and Mitigations

| Threat                                 | Mitigation                                                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Single stolen host**                 | Local TPM holds at most 1 of `k` vault shares; chip-bound tailnet state and PCR attestation fail off-network or after disk tampering.                                |
| **Whole-house theft**                  | Require at least one quorum voter in a separate physical zone (trusted off-site family node) or fall back to physical FIDO2 tap when the remote zone is unreachable. |
| **Evil-maid BIOS / bootloader tamper** | PCR `0`/`1`/`2`/`7` drift breaks both local LUKS2 auto-unlock and remote `tpm2_quote` verification before any peer releases an unseal share.                         |
| **Compromised tailnet control plane**  | Peer-to-peer mTLS verifies against pinned internal PKI trust bundles and fresh-nonce TPM quotes; the mesh is untrusted transport, not sole authentication.           |
| **Simultaneous multi-site outage**     | Offline FIDO2 / printed recovery kit bypasses automated quorum for operator-authorized break-glass recovery.                                                         |

## Open Trade-Offs and Unresolved Risks

- **Availability vs. anti-burglary threshold:** A `2-of-3` quorum with two nodes at home allows unattended home reboots when the off-site ISP is down, but two stolen home boxes meet quorum. A zone-weighted policy (`1 home + 1 off-site`) defeats whole-house burglary at the cost of requiring WAN reachability (or a hardware key tap) on full-home power restoration.
- **Remote BIOS updates:** Firmware updates at a remote family location can invalidate PCR `0`/`7` sealed shares; declarative re-enrollment and graceful recovery fallback must be tested before broad rollout.
- **Zero-CLI appliance UX:** Pinning TPM Endorsement Key certificates during browser-first home NAS onboarding without exposing CLI tooling remains an active design target.