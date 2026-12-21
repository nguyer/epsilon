const el = (selector) => document.querySelector(selector);
document
  .querySelectorAll("select")
  .forEach(
    (select) =>
      (select.onchange = () => location.assign(select.value + location.hash)),
  );
window.addEventListener("pageshow", () =>
  document
    .querySelectorAll("select")
    .forEach((select) => (select.querySelector("[selected]").selected = true)),
);
const normalize = (s) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const menu = el("#menu");
menu.onclick = () =>
  menu.setAttribute("aria-expanded", el("#sidebar").classList.toggle("open"));
document.addEventListener("click", (e) => {
  if (
    el("#sidebar").classList.contains("open") &&
    !e.target.closest("#menu,nav")
  )
    menu.click();
});
const viewer = el("#viewer");
document.querySelectorAll(".zoom").forEach(
  (link) =>
    (link.onclick = (e) => {
      e.preventDefault();
      const img = viewer.querySelector("img");
      img.src = link.href;
      img.alt = link.firstElementChild.alt;
      viewer.showModal();
    }),
);
const search = el("#search"),
  input = el("input"),
  results = el("#results");
function update() {
  const words = normalize(input.value).trim().split(/\s+/);
  const matches = window.sections.filter((s) =>
    words.every((w) => normalize(s.label + " " + s.body).includes(w)),
  );
  results.replaceChildren(
    ...matches.map((s) => {
      const a = document.createElement("a");
      a.href = s.link;
      a.textContent = s.label;
      a.onclick = () => search.close();
      return a;
    }),
  );
  if (!matches.length) results.textContent = results.dataset.empty;
}
el("#find").onclick = () => {
  update();
  search.showModal();
  input.select();
};
input.oninput = update;
input.onkeydown = (e) => {
  if (e.key === "Enter" || e.key === "ArrowDown") {
    e.preventDefault();
    if (e.key === "Enter") results.firstElementChild?.click();
    else results.firstElementChild?.focus();
  }
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && el("#sidebar").classList.contains("open"))
    menu.click();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (!viewer.open) el("#find").click();
  }
});
document.querySelectorAll("dialog").forEach(
  (d) =>
    (d.onclick = (e) => {
      if (e.target === d) d.close();
    }),
);
