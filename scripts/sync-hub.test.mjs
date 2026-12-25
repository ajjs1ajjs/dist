import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchReleases, selectLatest, selectLatestMatching, validateAsset } from './sync-hub.mjs';
import { withDedicatedReleases } from './release-sources.mjs';

const response = (data, status = 200) => ({ ok: status === 200, status, json: async () => data });
test('loads every release page and rejects incomplete listings', async () => {
  const seen = [];
  const data = await fetchReleases(async url => {
    seen.push(url);
    return response(seen.length === 1 ? Array.from({ length: 100 }, (_, i) => ({ tag_name: `other-v1.0.${i}` })) : [{ tag_name: 'bck-v1.0.0' }]);
  });
  assert.equal(data.length, 101);
  assert.match(seen[1], /page=2/);
  assert.equal(selectLatest(data)['bck-v'].tag_name, 'bck-v1.0.0');
  await assert.rejects(fetchReleases(async url => url.endsWith('page=1') ? response(Array(100).fill({})) : response([], 503)), /503/);
});
test('selects only stable semver and compares numeric components', () => {
  const result = selectLatest(['bck-v1.2.9', 'bck-v1.10.0', 'bck-v99.0.0-rc.1', 'bck-v2.0.0junk'].map(tag_name => ({ tag_name })));
  assert.equal(result['bck-v'].tag_name, 'bck-v1.10.0');
});

test('incomplete releases fail before the HTML can be written', () => {
  assert.throws(() => validateAsset('bck-v', { tag_name: 'bck-v1.2.3' }, null), /Missing required asset/);
  assert.doesNotThrow(() => validateAsset('bck-v', { tag_name: 'bck-v1.2.3' }, { browser_download_url: 'https://github.com/ajjs1ajjs/dist/releases/download/bck-v1.2.3/bck.tar.gz' }));
  assert.throws(() => validateAsset('bck-v', { tag_name: 'bck-v1.2.3' }, { browser_download_url: 'https://evil.example/file' }), /Missing required asset/);
  assert.doesNotThrow(() => validateAsset('sales-v', { tag_name: 'sales-v1.2.3' }, null));
});

test('selectLatestMatching picks newest valid asset per platform', () => {
  const releases = [
    {
      tag_name: 'rdm-v2.1.62',
      assets: [{
        name: 'RDM.Manager_2.1.62_aarch64.dmg',
        browser_download_url: 'https://github.com/ajjs1ajjs/dist/releases/download/rdm-v2.1.62/RDM.Manager_2.1.62_aarch64.dmg',
      }],
    },
    {
      tag_name: 'rdm-v2.1.59',
      assets: [{
        name: 'RDM.Manager_2.1.59_x64-setup.exe',
        browser_download_url: 'https://github.com/ajjs1ajjs/dist/releases/download/rdm-v2.1.59/RDM.Manager_2.1.59_x64-setup.exe',
      }],
    },
  ];
  assert.equal(selectLatestMatching(releases, 'rdm-v', /setup\.exe$/i).rel.tag_name, 'rdm-v2.1.59');
  assert.equal(selectLatestMatching(releases, 'rdm-v', /aarch64\.dmg$/i).rel.tag_name, 'rdm-v2.1.62');
});


test('course release resolves from its own repository and rejects unrelated download origins', async () => {
  const pdf = 'https://github.com/ajjs1ajjs/Slovakia_Language/releases/download/v1.4.0/Slovak-0-B2-full.pdf';
  const assets = [{ name: 'Slovak-0-B2-full.pdf', browser_download_url: pdf }];
  const releases = await withDedicatedReleases(
    [{ tag_name: 'slovakia-v1.2.1' }, { tag_name: 'bck-v1.2.3' }],
    [{ prefix: 'slovakia-v', sourceRepository: 'ajjs1ajjs/Slovakia_Language' }],
    async url => {
      assert.equal(url, 'https://api.github.com/repos/ajjs1ajjs/Slovakia_Language/releases/latest');
      return response({ tag_name: 'v1.4.0', assets });
    }
  );
  const latest = selectLatest(releases);
  assert.equal(latest['bck-v'].tag_name, 'bck-v1.2.3');
  assert.equal(latest['slovakia-v'].tag_name, 'slovakia-v1.4.0');
  assert.doesNotThrow(() => validateAsset('slovakia-v', latest['slovakia-v'], assets[0]));
  assert.throws(() => validateAsset('slovakia-v', latest['slovakia-v'], {
    browser_download_url: pdf.replace('/Slovakia_Language/', '/dist/'),
  }), /Missing required asset/);
});
