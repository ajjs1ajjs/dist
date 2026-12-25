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

## Signed Linux releases

The following versions publish Sigstore bundles for their Linux downloads.

- [BCK 0.10.46](https://github.com/ajjs1ajjs/dist/releases/tag/bck-v0.10.46) for x86_64.
- [MyGit 3.7.26](https://github.com/ajjs1ajjs/dist/releases/tag/mygit-v3.7.26) for amd64 and arm64.
- [Monitoring 3.6.7](https://github.com/ajjs1ajjs/dist/releases/tag/monitoring-v3.6.7) for amd64 and arm64.
- [Uptime Monitor 3.11.2](https://github.com/ajjs1ajjs/dist/releases/tag/uptime-v3.11.2) for amd64 and arm64.

## Reporting

Please report security issues privately to yaroslav.andreichuk@gmail.com. Do not
open public issues for undisclosed vulnerabilities.