const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const workerSource = readFileSync(resolve(__dirname, '../worker/papers.js'), 'utf8');

// The Worker is an ES module, while the site's Playwright project uses CommonJS.
const loadWorker = () => import(`data:text/javascript;base64,${Buffer.from(workerSource).toString('base64')}`);

test('worker resolves a legacy ACM identifier through DBLP when DOI lookups fail', async () => {
  const { handlePaperRequest } = await loadWorker();
  const doi = '10.5555/55823.55861';
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (url) => {
    if (url === `https://api.crossref.org/works/${encodeURIComponent(doi)}`) return new Response(null, { status: 404 });
    if (url === `https://dl.acm.org/doi/${doi}`) return new Response(null, { status: 403 });
    if (url === `https://api.openalex.org/works/https://doi.org/${doi}`) return new Response(null, { status: 404 });
    const endpoint = new URL(url);
    expect(endpoint.origin + endpoint.pathname).toBe('https://sparql.dblp.org/sparql');
    const query = endpoint.searchParams.get('query');
    expect(query).toContain('<http://dl.acm.org/citation.cfm?id=55823.55861>');
    expect(query).toContain('<http://dl.acm.org/citation.cfm?id=55861>');
    return Response.json({ results: { bindings: ['David Harel', 'Hagi Lachover'].map((name) => ({
      paper: { value: 'https://dblp.org/rec/conf/icse/HarelLNPPSS88' },
      title: { value: 'STATEMATE; A Working Environment for the Development of Complex Reactive Systems.' },
      author: { value: name },
      year: { value: '1988' },
    })) } });
  };
  try {
    const result = await handlePaperRequest(new URL(`https://example.com/?doi=${encodeURIComponent(doi)}`), { waitUntil() {} }, {
      makeCacheKey: () => doi, cacheableHeaders: () => ({}), jsonResponse: (body, status) => Response.json(body, { status }),
    });
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      doi,
      source: 'acm',
      title: 'STATEMATE; A Working Environment for the Development of Complex Reactive Systems.',
      authors: ['David Harel', 'Hagi Lachover'],
      published: '1988-01-01',
      absUrl: `https://dl.acm.org/doi/abs/${doi}`,
      pdfUrl: `https://dl.acm.org/doi/pdf/${doi}`,
    });
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});

test('worker resolves Program slicing when Crossref has no record and ACM blocks access', async () => {
  const { handlePaperRequest } = await loadWorker();
  const doi = '10.5555/800078.802557';
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (url) => {
    if (url === `https://api.crossref.org/works/${encodeURIComponent(doi)}`) return new Response(null, { status: 404 });
    if (url === `https://dl.acm.org/doi/${doi}`) return new Response(null, { status: 403 });
    expect(url).toBe(`https://api.openalex.org/works/https://doi.org/${doi}`);
    return Response.json({ title: 'Program slicing', publication_date: '1981-03-09',
      authorships: [{ author: { display_name: 'Mark Weiser' } }],
      primary_location: { raw_source_name: 'International Conference on Software Engineering' },
    });
  };
  try {
    const result = await handlePaperRequest(new URL(`https://example.com/?doi=${doi}`), { waitUntil() {} }, {
      makeCacheKey: () => doi, cacheableHeaders: () => ({}), jsonResponse: (body, status) => Response.json(body, { status }),
    });
    expect(await result.json()).toMatchObject({ doi, source: 'acm', title: 'Program slicing', authors: ['Mark Weiser'], published: '1981-03-09' });
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});

test('worker resolves legacy USENIX papers through the technical-sessions page', async () => {
  const { handlePaperRequest } = await loadWorker();
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const requests = [];
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (url) => {
    requests.push(url);
    return new Response(`
      <meta name="citation_title" content="Eidetic Systems" />
      <meta name="citation_author" content="David Devecsery" />
      <meta name="citation_publication_date" content="2014" />
      <meta name="citation_pdf_url" content="${url.includes('/technical-sessions/') ? 'https://www.usenix.org/system/files/conference/osdi14/osdi14-paper-devecsery.pdf' : 'https://www.usenix.org/system/files/osdi25-zhang-tony.pdf'}" />
    `);
  };
  const helpers = {
    makeCacheKey: (url, key, value) => new Request(`${url.origin}/?${key}=${encodeURIComponent(value)}`),
    cacheableHeaders: (type) => ({ 'Content-Type': type }),
    jsonResponse: (body, status) => Response.json(body, { status }),
  };
  try {
    const url = new URL('https://example.com/?usenix=osdi14-devecsery&legacy=1');
    const response = await handlePaperRequest(url, { waitUntil: () => {} }, helpers);
    expect(response.status).toBe(200);
    expect(requests).toEqual(['https://www.usenix.org/conference/osdi14/technical-sessions/presentation/devecsery']);
    expect(await response.json()).toMatchObject({
      title: 'Eidetic Systems',
      authors: ['David Devecsery'],
      published: '2014-01-01',
      absUrl: requests[0],
      pdfUrl: 'https://www.usenix.org/system/files/conference/osdi14/osdi14-paper-devecsery.pdf',
    });
    const normal = await handlePaperRequest(new URL('https://example.com/?usenix=osdi25-zhang-tony'), { waitUntil: () => {} }, helpers);
    expect(normal.status).toBe(200);
    expect(requests[1]).toBe('https://www.usenix.org/conference/osdi25/presentation/zhang-tony');
    expect((await normal.json()).pdfUrl).toBe('https://www.usenix.org/system/files/osdi25-zhang-tony.pdf');
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});
