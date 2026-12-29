// Resolve dedicated release repositories before either storefront writes its manifest.
export async function withDedicatedReleases(releases, products, fetchImpl = fetch) {
  const sources = products.filter(product => product.sourceRepository);
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const dedicated = await Promise.all(sources.map(async ({ prefix, sourceRepository }) => {
    const response = await fetchImpl(`https://api.github.com/repos/${sourceRepository}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`GitHub API ${response.status} for ${sourceRepository}`);
    const release = await response.json();
    const match = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(release?.tag_name);
    if (!match || release.draft || release.prerelease) throw new Error(`Invalid stable release for ${sourceRepository}`);
    return {
      ...release,
      tag_name: prefix + match[1],
      sourceRepository,
      sourceTag: release.tag_name,
    };
  }));
  return [
    ...releases.filter(release => !sources.some(({ prefix }) => release.tag_name?.startsWith(prefix))),
    ...dedicated,
  ];
}

export function isDedicatedAssetUrl(release, url) {
  return url.protocol === 'https:' && url.host === 'github.com'
    && url.pathname.startsWith(`/${release.sourceRepository}/releases/download/${release.sourceTag}/`);
}
