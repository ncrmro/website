# Add the AAS 27-456 research preview

Add a public preview at `/research/aiaa-2026/` using the existing research collection. The research index and dynamic sitemap discover the same canonical page. The preview carries no manuscript or supplementary artifacts.

Run website validation on the slim runner by default. Both attempts on the nano runner exhausted Node’s heap during Astro typechecking.

Observability: [Web Releases dashboard](https://grafana.ncrmro.com/d/workerd-web-releases/0f376fa) and [site audit collector](https://git.ncrmro.com/ncrmro/data-lake/src/branch/main/lake/site_audit.py). Verify HTTP 200, the canonical URL, crawler eligibility, and sitemap inclusion after deployment.

Product metrics: The [site-audit fact](https://git.ncrmro.com/ncrmro/data-lake/src/branch/main/lake/site_audit.py) records the daily URL crawl. [PostHog page facts](https://git.ncrmro.com/ncrmro/data-lake/src/branch/main/lake/posthog.py) support pathname reporting. [Cloudflare daily facts](https://git.ncrmro.com/ncrmro/data-lake/src/branch/main/lake/cloudflare.py) describe the domain, with no attribution to this individual page.
