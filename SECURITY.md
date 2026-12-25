# Security

## Installer verification

The BCK, MyGit, PyMon and Uptime Monitor installers verify the published SHA-256
checksums before installing release assets. Sigstore verification is available
for releases that include a `<artifact>.sigstore.json` asset for your architecture.
The regular release jobs can publish checksum-only assets.

Before requesting signature verification, verify that the exact release lists the
matching bundle and pin that version using its installer variable. For example,
for BCK set `BCK_VERSION` to the selected signed release version:

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/bck/install.sh \
  | sudo env BCK_VERSION="$BCK_VERSION" DIST_REQUIRE_SIGNATURE=1 bash
```

This mode requires Cosign and fails if the signature bundle is missing or
invalid. The bundle authenticates the release artifact. Obtain the installer
script through a trusted channel and review it before executing it as root.

## Reporting

Please report security issues privately to yaroslav.andreichuk@gmail.com. Do not
open public issues for undisclosed vulnerabilities.