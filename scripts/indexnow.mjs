#!/usr/bin/env node
// Submits the public CAFE OS pages to IndexNow (Bing, Yandex, Seznam, Naver and
// the crawlers that share the protocol), so a search engine can find the site
// without anyone opening an account.
//
// The key below is public by design: the same string is served from the site root
// as /<KEY>.txt, and that file is how the engine verifies it may accept URLs for
// this host.
//
// Usage:
//   node scripts/indexnow.mjs                     submits every URL in the sitemap
//   node scripts/indexnow.mjs https://.../auth    submits the URLs you pass
//
// Run it after a change reaches main and the deploy has finished. It only talks
// to the IndexNow endpoint; it changes nothing in the repo.

const HOST = "little-cafe-command.cafeos.workers.dev";
const KEY = "0887cc2473e2649eca2c2ba21e69b4c3";
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const ENDPOINT = "https://api.indexnow.org/indexnow";
/**
 * Default list = every URL in the site's own sitemap, which the Worker builds
 * from the pages that actually exist (and includes /reviews only while there is
 * at least one published testimonial). Pass URLs on the command line to submit
 * a narrower set, e.g. the pages that just changed.
 */
async function sitemapUrls() {
  const response = await fetch(`https://${HOST}/sitemap.xml`);
  if (!response.ok) throw new Error(`sitemap fetch failed: ${response.status}`);
  const xml = await response.text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());
}

const passed = process.argv.slice(2).filter((arg) => /^https?:\/\//.test(arg));
const urlList = passed.length > 0 ? passed : await sitemapUrls();
if (urlList.length === 0) {
  console.error("no URLs to submit");
  process.exit(1);
}

const response = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList }),
});

// 200 means accepted, 202 means accepted but the key is still being checked.
console.log(`IndexNow ${response.status} ${response.statusText} — ${urlList.length} URL(s)`);
if (!response.ok) {
  console.error(await response.text().catch(() => ""));
  process.exit(1);
}
