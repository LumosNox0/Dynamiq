// An editor is a self-contained instance; the outer document owns the layout.
if (new URLSearchParams(window.location.search).has("workspace-area")) {
  document.documentElement.classList.add("workspace-editor");
  void import("./main");
} else {
  void import("./workspace-ui");
}
