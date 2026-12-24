---
title: Terms of Use
permalink: /terms/
---

<section class="page-head">
  <div>
    <p class="eyebrow">Legal</p>
    <h1>Terms of Use</h1>
  </div>
</section>

<section class="prose legal-copy">
  <h2>Operator</h2>
  <p>This website is operated by <strong>{{ site.company.name }}</strong>, VAT ID {{ site.company.vat_id }}. Contact: <a href="mailto:{{ site.company.email }}">{{ site.company.email }}</a>.</p>

  <h2>Informational Use</h2>
  <p>The website provides curated links, summaries, and references for general informational purposes. Content may be incomplete, outdated, generated, or based on third-party sources. Do not rely on it as legal, financial, medical, security, or professional advice.</p>

  <h2>External Services and Links</h2>
  <p>External links open third-party websites. Those websites are governed by their own terms, privacy policies, cookie policies, and security practices.</p>

  <h2 id="open-licences">Openly Licensed Sources</h2>
  <p>Excerpts from these sources are shortened, and may be rewritten by AI, under the licence or reuse terms linked next to each one. The excerpts stay under those terms.</p>
  <ul>
    {% for source_file in site.data.sources %}{% for source in source_file[1] %}{% if source.enabled and source.license %}
    <li>{{ source.name | escape }}: <a href="{{ source.license_url | escape }}">{{ source.license | escape }}</a></li>
    {% endif %}{% endfor %}{% endfor %}
  </ul>

  <h2>No Warranty</h2>
  <p>The site is provided on an "as is" and "as available" basis. {{ site.company.name }} does not guarantee uninterrupted availability, accuracy, completeness, or suitability for a specific purpose.</p>

  <h2>Acceptable Use</h2>
  <p>Do not misuse the site, attempt to disrupt its delivery, scrape it in a way that harms availability, or use it for unlawful purposes.</p>

  <h2>Changes</h2>
  <p>These terms may be updated when the site or its operating model changes.</p>

  <p class="meta">Last updated: 2026-12-24</p>
</section>
