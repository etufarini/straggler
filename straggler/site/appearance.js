// Apply the saved scheme before the stylesheet and page content are parsed.
(() => {
  const key = "straggler-site-appearance";
  const root = document.documentElement;
  let mode = "system";
  try {
    const saved = localStorage.getItem(key);
    if (saved === "light" || saved === "dark") mode = saved;
  } catch {
    // Storage can be disabled. The selector still works for this page.
  }
  root.dataset.appearance = mode;

  document.addEventListener("DOMContentLoaded", () => {
    const select = document.getElementById("appearance");
    const source = document.querySelector(".chat-preview source");
    const systemQuery = source.media;

    function apply() {
      root.dataset.appearance = select.value;
      source.media =
        select.value === "system"
          ? systemQuery
          : select.value === "light"
            ? "all"
            : "not all";
    }

    select.value = mode;
    apply();
    select.parentElement.hidden = false;
    select.addEventListener("change", () => {
      apply();
      try {
        if (select.value === "system") localStorage.removeItem(key);
        else localStorage.setItem(key, select.value);
      } catch {
        // Keep the session choice even when the browser blocks storage.
      }
    });
  });
})();
