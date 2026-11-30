# Security

## Installer verification

Linux installers download release archives and verify their SHA-256 checksums before
installation. Release signatures are supported through Sigstore bundles, but many
existing releases predate signing. To require a valid signature, run:

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/bck/install.sh \
  | sudo env DIST_REQUIRE_SIGNATURE=1 bash
```

A trusted Cosign binary must be installed for signature verification. Checksums
detect corruption; they do not authenticate the origin of an unsigned release.

## Reporting

Please report security issues privately to yaroslav.andreichuk@gmail.com. Do not
open public issues for undisclosed vulnerabilities.