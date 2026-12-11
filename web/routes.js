export function projectRoute(entry, edit = false) {
  const [host, user, ...name] = entry.repo.split("/");
  const params = new URLSearchParams({ user, repo: name.join("/") });
  if (host !== "github.com") params.set("host", host);
  if (entry.branch) params.set("branch", entry.branch);
  if (edit) params.set("page", "settings");
  return "./repo?" + params.toString();
}
export function navigate(url) {
  history.pushState(null, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
