// Home page: switch between the newspaper and the list, remembered per browser.
(() => {
  const toolbar = document.querySelector("[data-home-view-toolbar]");
  if (!toolbar) return;
  for (const link of toolbar.querySelectorAll("[data-home-view-set]")) {
    const view = link.dataset.homeViewSet;
    // Without JavaScript the list link goes to /news/; with it, a shareable URL.
    link.href = `${location.pathname}?view=${view}`;
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      document.documentElement.dataset.homeView = view;
      try { localStorage.setItem("home-view", view); } catch {}
      history.replaceState(null, "", link.href);
      // The clicked link is now hidden: keep keyboard focus on its counterpart.
      toolbar.querySelector(`[data-home-view-set]:not([data-home-view-set="${view}"])`)?.focus();
    });
  }
})();

// Alvagante Chronicles: picture fallbacks and "Download PDF" (print to PDF).
(() => {
  const paper = document.querySelector("[data-chronicle]");
  if (!paper) return;

  // Dead hotlinked pictures: drop the whole figure instead of a broken icon.
  const dropFigure = (img) => {
    const story = img.closest(".chron-story");
    img.closest("figure")?.remove();
    story?.classList.remove("has-image");
  };
  for (const img of paper.querySelectorAll("img[data-chron-img]")) {
    if (img.complete && img.naturalWidth === 0 && img.currentSrc) dropFigure(img);
    else img.addEventListener("error", () => dropFigure(img), { once: true });
  }

  // Lazy pictures below the fold would print blank: force-load them first.
  const loadAll = (timeoutMs) => {
    const pending = [...paper.querySelectorAll("img[data-chron-img]")].map((img) => {
      img.loading = "eager";
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      });
    });
    const timeout = new Promise((resolve) => setTimeout(resolve, timeoutMs));
    return Promise.race([Promise.all(pending), timeout]);
  };

  window.addEventListener("beforeprint", () => {
    for (const img of paper.querySelectorAll("img[data-chron-img]")) img.loading = "eager";
  });

  const button = document.querySelector("[data-chronicle-pdf]");
  if (!button) return;
  button.addEventListener("click", async () => {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Preparing…";
    await loadAll(8000);
    button.disabled = false;
    button.textContent = label;
    // The document title becomes the default PDF file name in most browsers.
    const title = document.title;
    document.title = button.dataset.chronicleFilename || title;
    window.addEventListener("afterprint", () => { document.title = title; }, { once: true });
    window.print();
  });
})();
