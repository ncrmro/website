# Publish the ncrmro contributor root certificates

Serve both independent ncrmro signing roots at `/.well-known/root-ca.pem`.
This file supports discovery. It grants no signing authority or automatic trust.
Verify the SHA-256 certificate fingerprints independently before pinning a root
for a specific publisher and purpose.

Both self-signatures and live hardware public keys matched the two PEM
certificates. Verify the deployed response against the reviewed bundle.

Observability: N/A
Product metrics: N/A
