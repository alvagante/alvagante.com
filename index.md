---
title: Dashboard
seo_title: Alvagante
description: Personal dashboard by Alessandro Franceschi with curated links, AI engineering notes, and daily AI-assisted news digests on AI, security, IT, technology, gaming, science, geopolitics, and economy.
body_class: home chronicle-page
extra_css: [/assets/css/chronicles.css]
extra_js: [/assets/js/chronicles.js]
---

{% assign source_count = 0 %}
{% for source_file in site.data.sources %}
  {% assign enabled_sources = source_file[1] | where: "enabled", true | size %}
  {% assign source_count = source_count | plus: enabled_sources %}
{% endfor %}

{% assign interests = site.data.link_topics | where: "slug", "interests" | first %}
{% assign digest_files = site.data.generated.news %}
{% if digest_files %}
  {% assign latest_pair = digest_files | sort | last %}
  {% assign latest = latest_pair[1] %}
  {% assign latest_date = latest.date | default: latest_pair[0] %}
  {% assign ranked_items = latest.items | sort: "relevance" | reverse %}
  {% assign latest_categories = latest.items | map: "category" | uniq | sort %}
{% endif %}

{% if latest %}
{% assign paper_date = latest_pair[0] %}
{% assign paper_editions = site.chronicles | sort: "digest_date" %}
{% assign paper_no = paper_editions.size %}
<script>
  // Runs before the news is painted: ?view= wins, then the remembered choice, then the newspaper.
  (() => {
    let view = new URLSearchParams(location.search).get("view");
    try { view = view || localStorage.getItem("home-view"); } catch {}
    document.documentElement.dataset.homeView = view === "list" ? "list" : "paper";
  })();
</script>
<div class="chronicle-toolbar" data-home-view-toolbar>
  <a class="home-paper" href="{{ '/news/' | relative_url }}" data-home-view-set="list">Switch to list view</a>
  <a class="home-list" href="{{ '/' | relative_url }}" data-home-view-set="paper">Switch to newspaper view</a>
  <a class="home-paper" href="{{ '/extravagante/' | append: paper_date | append: '/' | relative_url }}">Edition of {{ paper_date }}</a>
  <button type="button" class="chronicle-toolbar__pdf home-paper" data-chronicle-pdf data-chronicle-filename="extravagante-{{ paper_date }}" title="Opens the print dialog: choose &ldquo;Save as PDF&rdquo; as destination">Download PDF</button>
</div>
<div class="home-paper">
{% include chronicle.html date=paper_date edition_no=paper_no %}
</div>
{% endif %}

<div{% if latest %} class="home-list"{% endif %}>
<section class="front" aria-labelledby="front-title">
  <div class="container front__grid">
    <div class="front__text">
      <h1 id="front-title">News of today</h1>
      <p class="lead">Ranked from {{ source_count }} feeds across {{ interests.children.size }} topics, rebuilt every morning.</p>
      <div class="actions">
        <a class="btn btn--primary" href="{{ '/news/' | relative_url }}">Open the full digest</a>
        <a class="btn" href="{{ '/rss.xml' | relative_url }}">RSS feed</a>
      </div>
    </div>

    {% if latest %}
      <div class="sheet front__sheet">
        <div class="sheet__head">
          <h2>Front page</h2>
          <time class="num" datetime="{{ latest_date | date: '%Y-%m-%d' }}">{{ latest_date | date: "%-d %b %Y" }}</time>
        </div>
        <table class="ledger">
          <caption class="visually-hidden">The highest ranked story in each topic today</caption>
          <thead>
            <tr><th scope="col">Topic</th><th scope="col">Story</th><th scope="col" class="num">Score</th></tr>
          </thead>
          <tbody>
            {% for category in latest_categories %}
              {% assign lead_item = ranked_items | where: "category", category | first %}
              <tr>
                <th scope="row">{{ category }}</th>
                <td>
                  <a href="{{ lead_item.url }}" target="_blank" rel="noopener noreferrer">{% if lead_item.source_favicon %}<img class="source-favicon" src="{{ lead_item.source_favicon | escape }}" alt="" width="16" height="16" loading="lazy">{% endif %}{{ lead_item.title | default: lead_item.url }}</a>
                </td>
                <td class="num">{% include score.html value=lead_item.relevance %}</td>
              </tr>
            {% endfor %}
          </tbody>
        </table>
      </div>
    {% endif %}
  </div>
</section>

<section class="stories" aria-labelledby="stories-title">
  <div class="container">
    <div class="split-head">
      <h2 id="stories-title">Every story, by topic</h2>
      <p class="lead">{{ latest.items.size | default: 0 }} items from today's digest, highest score first.</p>
    </div>

    {% if latest %}
      <div class="home-news" data-home-news>
        <div class="home-news__topics" role="group" aria-label="Filter stories by topic">
          <button class="is-active" type="button" data-home-news-category="all" aria-pressed="true" aria-controls="home-news-list">
            <span data-home-news-label>All topics</span><span class="num">{{ latest.items.size }}</span>
          </button>
          {% for category in latest_categories %}
            {% assign category_items = latest.items | where: "category", category %}
            <button type="button" data-home-news-category="{{ category | downcase | escape }}" aria-pressed="false" aria-controls="home-news-list">
              <span data-home-news-label>{{ category }}</span><span class="num">{{ category_items.size }}</span>
            </button>
          {% endfor %}
        </div>

        <div class="home-news__head">
          <h3 data-home-news-heading>All topics</h3>
          <p class="home-news__status" role="status" data-home-news-status>{{ latest.items.size }} items, ranked by relevance</p>
        </div>

        <ol class="story-list" id="home-news-list">
          {% for item in ranked_items %}
            <li class="story" data-news-item data-news-category="{{ item.category | downcase | escape }}">
              <span class="story__topic">{{ item.category }}</span>
              <a class="story__title" href="{{ item.url }}" target="_blank" rel="noopener noreferrer">{{ item.title | default: item.url }}</a>
              {% if item.summary and item.summary != "" %}
                <div class="story__summary">
                  <p class="clamp" data-clamp>{{ item.summary | strip_html | normalize_whitespace }}</p>
                </div>
              {% endif %}
              <span class="story__source">{% if item.source_favicon %}<img class="source-favicon" src="{{ item.source_favicon | escape }}" alt="" width="16" height="16" loading="lazy">{% endif %}{{ item.source }}</span>
              <time class="story__date num" datetime="{{ item.published_at | date_to_xmlschema }}">{{ item.published_at | date: "%b %-d" }}</time>
              <span class="story__score num">{% include score.html value=item.relevance %}</span>
            </li>
          {% endfor %}
        </ol>
      </div>
    {% else %}
      <p class="empty">No generated digest yet. Run <code>swamp workflow run daily-news</code> after configuring the model.</p>
    {% endif %}
  </div>
</section>
{% if latest %}<div class="container">{% include news-notice.html %}</div>{% endif %}
</div>

