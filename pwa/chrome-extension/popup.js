// Saves a link into Abundance Local (the Windows app) on this PC, like the phone's share sheet.
// The app listens on http://127.0.0.1:8787; /share only accepts requests from this PC sent by a
// browser extension, so no key is needed.

const APP = "http://127.0.0.1:8787/share";
const NEW = "__new__";
const LAST_CATEGORY = "lastCategory";

const $ = (id) => document.getElementById(id);
const form = $("form");
const titleInput = $("title");
const urlLine = $("url");
const select = $("category");
const newCategory = $("newCategory");
const comment = $("comment");
const save = $("save");
const statusLine = $("status");

const params = new URLSearchParams(location.search);
if (params.has("window")) document.body.classList.add("window");

let link = { url: "", title: "" };

function setStatus(text, kind = "") {
  statusLine.textContent = text;
  statusLine.className = kind;
}

/** The link to save: from the right-click menu, from ?url= (tests), or the current tab. */
async function pickLink() {
  if (params.has("url")) return { url: params.get("url") || "", title: params.get("title") || "" };
  const { pending } = await chrome.storage.session.get("pending");
  if (pending && pending.url) {
    await chrome.storage.session.remove("pending");
    return pending;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return { url: (tab && tab.url) || "", title: (tab && tab.title) || "" };
}

function fillCategories(categories, last) {
  select.replaceChildren();
  const add = (value, label) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    select.append(o);
  };
  add("", "No category");
  for (const c of categories) add(c, c);
  add(NEW, "+ New category…");
  select.value = last && categories.includes(last) ? last : "";
}

select.addEventListener("change", () => {
  newCategory.hidden = select.value !== NEW;
  if (!newCategory.hidden) newCategory.focus();
});

async function start() {
  link = await pickLink();
  if (!/^https?:\/\//i.test(link.url)) {
    setStatus("Only web pages (http or https) can be saved.", "error");
    return;
  }
  titleInput.value = link.title || link.url;
  urlLine.textContent = link.url;
  urlLine.title = link.url;

  let categories;
  try {
    const res = await fetch(APP);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    categories = Array.isArray(data.categories) ? data.categories : [];
  } catch (e) {
    const offline = e instanceof TypeError; // fetch couldn't connect
    setStatus(
      offline ? "Abundance Local isn't running on this PC. Open it (or check the tray by the clock) and try again." : String(e.message || e),
      "error"
    );
    return;
  }
  const { [LAST_CATEGORY]: last } = await chrome.storage.local.get(LAST_CATEGORY);
  fillCategories(categories, last);
  form.hidden = false;
  comment.focus();
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const category = select.value === NEW ? newCategory.value.trim() : select.value;
  save.disabled = true;
  setStatus("Saving…");
  try {
    const res = await fetch(APP, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: link.url, title: titleInput.value.trim() || link.url, category, comment: comment.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    await chrome.storage.local.set({ [LAST_CATEGORY]: category });
    form.hidden = true;
    setStatus(category ? `Saved to Links · ${category} ✓` : "Saved to Links ✓", "ok");
    setTimeout(() => window.close(), 1200);
  } catch (err) {
    save.disabled = false;
    setStatus(
      err instanceof TypeError ? "Abundance Local isn't running on this PC. Open it and try again." : `Couldn't save: ${err.message || err}`,
      "error"
    );
  }
});

// Ctrl+Enter saves from anywhere in the form.
form.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form.requestSubmit();
});

void start();
