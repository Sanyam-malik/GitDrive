let path = "";
let cloned = false;
let activeItem = null;
let repoEncrypted = false;


let fileData = [];
let rows = [];
let selectedIndex = -1;

let sortKey = "name";
let sortAsc = true;

/* ---------------- MONACO ---------------- */

let monacoEditor = null;
let monacoReady = false;
let autoSaveTimer = null;

require.config({
  paths: {
    vs: "https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs"
  }
});

require(["vs/editor/editor.main"], () => {
  monacoReady = true;
});

/* ---------------- MODALS ---------------- */

const cloneModal = new bootstrap.Modal("#cloneModal");
const renameModal = new bootstrap.Modal("#renameModal");
const deleteModal = new bootstrap.Modal("#deleteModal");

cloneModal.show();

/* ---------------- THEME ---------------- */

const html = document.documentElement;
const themeToggle = document.getElementById("themeToggle");
const previewPane = document.getElementById("previewPane");
const previewTitle = document.getElementById("previewTitle");
const previewBody = document.getElementById("previewBody");
const loader = document.getElementById("loader");

function languageFromExtension(ext) {
  const map = {
    js: "javascript",
    ts: "typescript",
    py: "python",
    html: "html",
    css: "css",
    json: "json",
    md: "markdown",
    yml: "yaml",
    yaml: "yaml",
    sh: "shell",
    go: "go",
    java: "java",
    c: "c",
    cpp: "cpp",
    rs: "rust",
    php: "php",
    sql: "sql",
    xml: "xml",
    txt: "plaintext"
  };
  return map[ext] || "plaintext";
}


function showLoader(text = "Loading…") {
    loader.querySelector(".fw-semibold").textContent = text;
    loader.classList.remove("d-none");
}

function hideLoader() {
    loader.classList.add("d-none");
}

function renderBreadcrumbs() {
    const bc = document.getElementById("breadcrumbs");
    bc.innerHTML = "";

    if(!path) return;

    // visual separator after logo
    const sep = document.createElement("li");
    sep.className = "breadcrumb-item";
    sep.textContent = "";
    bc.appendChild(sep);

    let accum = "";

    path.split("/").filter(Boolean).forEach((part, i, arr) => {
        accum += part + "/";

        const li = document.createElement("li");
        li.className =
            i === arr.length - 1 ?
            "breadcrumb-item active" :
            "breadcrumb-item";

        if(i === arr.length - 1) {
            li.textContent = part;
        } else {
            li.innerHTML = `<a onclick="goPath('${accum}')">${part}</a>`;
        }

        bc.appendChild(li);
    });
}


function setCommitEnabled(enabled) {
    const btn = document.getElementById("commitBtn");
    if(!btn) return;

    btn.disabled = !enabled;
    btn.classList.toggle("disabled", !enabled);
}

function goPath(p) {
    path = p;
    loadFiles();
}


function closePreview() {
    previewPane.classList.add("d-none");
    previewBody.innerHTML = "";
    previewTitle.textContent = "";

    disposeMonaco();

    // optional: deselect active file row
    document.querySelectorAll(".file-row.active")
        .forEach(row => row.classList.remove("active"));
}

function previewFile(file) {
    const name = file.name;
    const parts = name.split(".");
    const ext = parts.length > 1 ? parts.pop().toLowerCase() : "";
    const url = `/api/file?path=${encodeURIComponent(path + file.name)}`;

    previewPane.classList.remove("d-none");
    previewTitle.textContent = file.name;
    previewBody.innerHTML = "";

    /* ---------- BINARY / MEDIA ---------- */

    if(["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) {
        previewBody.innerHTML = `<img src="${url}" class="img-fluid">`;
        return;
    }

    if(ext === "pdf") {
        previewBody.innerHTML = `
      <iframe src="${url}" class="preview-iframe"></iframe>
    `;
        return;
    }

    if(["mp4", "webm"].includes(ext)) {
        previewBody.innerHTML = `
      <video controls style="width:100%">
        <source src="${url}">
      </video>
    `;
        return;
    }

    if(["mp3", "wav", "ogg"].includes(ext)) {
        previewBody.innerHTML = `
      <audio controls style="width:100%">
        <source src="${url}">
      </audio>
    `;
        return;
    }

    /* ---------- TEXT (DEFAULT) ---------- */
    /* Includes:
       - no extension
       - all programming languages
       - configs, dotfiles, scripts
    */

    fetch(url)
  .then(r => r.text())
  .then(text => {
    disposeMonaco(); // 👈 IMPORTANT

    previewBody.innerHTML =
      `<div id="monacoEditor"
            style="width:100%; height:100%;"></div>`;

    if (!monacoReady) return;

    const theme =
      html.getAttribute("data-bs-theme") === "dark"
        ? "vs-dark"
        : "vs";

currentFilePath = path + file.name;
lastSavedValue = text;

monacoEditor = monaco.editor.create(
  document.getElementById("monacoEditor"),
  {
    value: text,
    language: languageFromExtension(ext),
    theme,
    readOnly: false,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    wordWrap: "on"
  }
);

const model = monacoEditor.getModel();

model.onDidChangeContent(() => {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);

  autoSaveTimer = setTimeout(() => {
    const value = model.getValue();

    if (value === lastSavedValue) return;

    console.log("💾 autosave:", currentFilePath);

    fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: currentFilePath,
        content: value
      })
    })
      .then(r => {
        if (!r.ok) throw new Error("save failed");
        lastSavedValue = value;
        loadGitStatus();
      })
      .catch(err => console.error("autosave error", err));
  }, 800);
});


  });


}


function downloadItem(name) {
    const fullPath = path + name;
    const url = `/api/download?path=${encodeURIComponent(fullPath)}`;

    showLoader("Preparing download…");

    const a = document.createElement("a");
    a.href = url;
    a.download = name;

    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    // Browsers start download immediately → hide loader shortly after
    setTimeout(hideLoader, 600);
}



function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}

function disposeMonaco() {
  if (monacoEditor) {
    monacoEditor.dispose();
    monacoEditor = null;
  }
}

function setTheme(theme) {
    html.setAttribute("data-bs-theme", theme);
    localStorage.setItem("theme", theme);
    if (monacoEditor) {
      monaco.editor.setTheme(theme === "dark" ? "vs-dark" : "vs");
    }
    themeToggle.innerHTML =
        theme === "dark" ?
        `<i class="bi bi-sun g-color"></i>` :
        `<i class="bi bi-moon g-color"></i>`;
}

themeToggle.onclick = () =>
    setTheme(html.getAttribute("data-bs-theme") === "dark" ? "light" : "dark");

setTheme(localStorage.getItem("theme") || "light");

/* ---------------- HELPERS ---------------- */

function loadRepoInfo() {
    return fetch("/api/repo/info")
        .then(r => r.json())
        .then(info => {
            repoEncrypted = !!info.encrypted;
            updateEncryptionButtons();
        })
        .catch(() => {
            repoEncrypted = false;
            updateEncryptionButtons();
        });
}

function updateEncryptionButtons() {
    const encryptBtn = document.getElementById("encryptBtn");
    const decryptBtn = document.getElementById("decryptBtn");

    if (!encryptBtn || !decryptBtn) return;

    if (!cloned) {
        encryptBtn.classList.add("d-none");
        decryptBtn.classList.add("d-none");
        return;
    }

    if (repoEncrypted) {
        encryptBtn.classList.add("d-none");
        decryptBtn.classList.remove("d-none");
    } else {
        decryptBtn.classList.add("d-none");
        encryptBtn.classList.remove("d-none");
    }
}


function formatSize(bytes) {
    if(bytes === 0) return "-";
    const units = ["B", "KB", "MB", "GB"];
    let i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(1) + " " + units[i];
}

function formatDate(ts) {
    return new Date(ts * 1000).toLocaleString();
}

/* ---------------- SORT ---------------- */

function sortBy(key) {
    if(sortKey === key) sortAsc = !sortAsc;
    else {
        sortKey = key;
        sortAsc = true;
    }
    renderFiles();
}

/* ---------------- FILES ---------------- */

function loadFiles() {
    if(!cloned) return;

    showLoader("Loading files…");

    fetch(`/api/list?path=${path}`)
        .then(r => r.json())
        .then(data => {
            fileData = data.filter(f => f.name !== ".git");
            renderFiles();
            renderBreadcrumbs();
            loadGitStatus();
            closePreview();
            setTimeout(hideLoader, 300);
        });
}

function renderFiles() {
    files.innerHTML = "";

    const folders = fileData.filter(f => f.is_dir);
    const regularFiles = fileData.filter(f => !f.is_dir);

    //  const sorter = (a, b) => {
    //    let va = a[sortKey];
    //    let vb = b[sortKey];
    //
    //    if (typeof va === "string") {
    //      va = va.toLowerCase();
    //      vb = vb.toLowerCase();
    //    }
    //
    //    if (va < vb) return sortAsc ? -1 : 1;
    //    if (va > vb) return sortAsc ? 1 : -1;
    //    return 0;
    //  };
    //
    //  folders.sort(sorter);
    //  regularFiles.sort(sorter);

    [...folders, ...regularFiles].forEach(f => {
        let tr = document.createElement("tr");
        tr.className = "file-row";

        tr.onclick = () => {
            selectedIndex = rows.indexOf(tr);
            updateActiveRow();
        };

        tr.ondblclick = () => {
            if(f.is_dir) {
                path += f.name + "/";
                loadFiles();
                previewPane.classList.add("d-none");
            } else {
                previewFile(f);
            }
        };

        tr.oncontextmenu = e => {
            e.preventDefault();
            activeItem = f.name;
            contextMenu.style.top = `${e.clientY}px`;
            contextMenu.style.left = `${e.clientX}px`;
            contextMenu.style.display = "block";
        };

        tr.innerHTML = `
      <td>
        <div class="file-name">
          <i class="bi ${f.is_dir ? "bi-folder-fill g-color" : "bi-file-earmark g-color"}"></i>
          ${f.name}
        </div>
      </td>
      <td class="text-end">${f.is_dir ? "-" : formatSize(f.size)}</td>
      <td class="text-end">${formatDate(f.mtime)}</td>
    `;

        files.appendChild(tr);
    });

    rows = Array.from(document.querySelectorAll(".file-row"));
    selectedIndex = rows.length ? 0 : -1;
    updateActiveRow();
}

/* ---------------- ACTIVE ---------------- */

function updateActiveRow() {
    rows.forEach(r => r.classList.remove("active"));
    if(rows[selectedIndex]) {
        rows[selectedIndex].classList.add("active");
        rows[selectedIndex].scrollIntoView({
            block: "nearest"
        });
    }
}

/* ---------------- ACTIONS ---------------- */

function cloneRepo() {
    const payload = {
        url: repoUrl.value,
        username: user.value || null,
        password: pass.value || null
    };

    if(document.getElementById("authorFields")?.style.display !== "none") {
        payload.git_name = gitName.value || null;
        payload.git_email = gitEmail.value || null;
    }

    showLoader("Cloning repository…");
    fetch("/api/clone", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    }).then(() => {
        cloned = true;
        cloneModal.hide();
        fileView.style.display = "block";
        commitBar.style.display = "flex";
        loadRepoInfo();
        hideLoader();
        loadFiles();
    });
}

function convertToEncrypted() {
    if (!confirm("Convert repository to ENCRYPTED format?\n\nAll files will be encrypted.")) {
        return;
    }

    showLoader("Encrypting repository…");

    fetch("/api/repo/encrypt", {
        method: "POST"
    }).then(r => {
        if (!r.ok) throw new Error("encrypt failed");

        return loadRepoInfo();
    }).then(() => {
        loadFiles();
        hideLoader();
    }).catch(err => {
        console.error(err);
        hideLoader();
        alert("Encryption failed");
    });
}


function gitAddBulk(files = []) {
  if (!files.length) return;

  showLoader(`Staging ${files.length} files…`);

  fetch("/api/git/bulk/add", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths: files })
  })
    .then(r => {
      if (!r.ok) throw new Error("Bulk add failed");
    })
    .then(() => {
      hideLoader();
      loadFiles();
    })
    .catch(err => {
      hideLoader();
      console.error(err);
    });
}


function gitRevertBulk(files = []) {
  if (!files.length) return;
  if (!confirm(`Revert ${files.length} file(s)?`)) return;

  showLoader("Reverting files…");

  Promise.all(
    files.map(f =>
      fetch("/api/git/revert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: f })
      })
    )
  ).then(() => {
    hideLoader();
    loadFiles();
  });
}


function convertToNormal() {
    if (!confirm("Convert repository to NORMAL format?\n\nAll files will be decrypted.")) {
        return;
    }

    showLoader("Decrypting repository…");

    fetch("/api/repo/decrypt", {
        method: "POST"
    }).then(r => {
        if (!r.ok) throw new Error("decrypt failed");

        return loadRepoInfo();
    }).then(() => {
        loadFiles();
        hideLoader();
    }).catch(err => {
        console.error(err);
        hideLoader();
        alert("Decryption failed");
    });
}


function openRename(name) {
    activeItem = name;
    renameInput.value = name;
    renameModal.show();
}

function gitAdd(file) {
    fetch("/api/git/add", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            path: file
        })
    }).then(loadFiles);
}

function gitRevert(file) {
    if(!confirm(`Revert changes in "${file}"?`)) return;

    fetch("/api/git/revert", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            path: file
        })
    }).then(loadFiles);
}


function confirmRename() {
    fetch("/api/rename", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            src: path + activeItem,
            dst: path + renameInput.value.trim()
        })
    }).then(() => {
        renameModal.hide();
        loadFiles();
    });
}

function openDelete(name) {
    activeItem = name;
    deleteText.textContent = `Delete "${name}"?`;
    deleteModal.show();
}

function confirmDelete() {
    fetch("/api/delete", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            path: path + activeItem
        })
    }).then(() => {
        deleteModal.hide();
        loadFiles();
    });
}

function commitChanges() {
    showLoader("Saving changes…");
    fetch("/api/commit", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            message: commitMsg.value
        })
    }).then(data => {
        setTimeout(hideLoader, 300);
        loadFiles();
    });
}

/* ---------------- GIT STATUS ---------------- */

function loadGitStatus() {
    fetch("/api/status")
        .then(r => r.json())
        .then(data => {
            changesList.innerHTML = "";

            const addSection = (label, items, cls, options = {}) => {
  if (!items.length) return;

  const li = document.createElement("li");
  li.className = "list-group-item";

  const bulkActions = `
    <div class="btn-group btn-group-sm ms-2">
      ${options.add ? `
        <button class="btn btn-outline-success"
                onclick='gitAddBulk(${JSON.stringify(items)})'
                title="Add all">
          <i class="bi bi-plus-square"></i>
        </button>` : ""}
      ${options.revert ? `
        <button class="btn btn-outline-danger"
                onclick='gitRevertBulk(${JSON.stringify(items)})'
                title="Revert all">
          <i class="bi bi-arrow-counterclockwise"></i>
        </button>` : ""}
    </div>
  `;

  li.innerHTML = `
    <div class="d-flex justify-content-between align-items-center">
      <strong class="${cls}">${label}</strong>
      ${bulkActions}
    </div>

    <ul class="mb-0 mt-2">
      ${items.map(f => `
        <li class="d-flex justify-content-between align-items-center py-1">
          <span>${f}</span>
          <span class="btn-group btn-group-sm">
            ${options.add ? `
              <button class="btn btn-outline-success"
                      onclick="gitAdd('${f}')">
                <i class="bi bi-plus"></i>
              </button>` : ""}
            ${options.revert ? `
              <button class="btn btn-outline-danger"
                      onclick="gitRevert('${f}')">
                <i class="bi bi-arrow-counterclockwise"></i>
              </button>` : ""}
          </span>
        </li>
      `).join("")}
    </ul>
  `;

  changesList.appendChild(li);
};



            addSection("Modified", data.modified || [], "text-warning", {
                add: true,
                revert: true
            });

            addSection("Added (staged)", data.added || [], "text-success", {
                revert: true
            });

            addSection("Deleted", data.deleted || [], "text-danger", {
                revert: true
            });

            addSection("Untracked", data.untracked || [], "text-muted", {
                add: true,
                revert: true
            });

            const hasTrackedChanges =
                (data.modified && data.modified.length > 0) ||
                (data.added && data.added.length > 0);

            setCommitEnabled(hasTrackedChanges);

            const hasChanges = Object.values(data).some(v => v.length);
            document.getElementById("changesContainer").style.display =
                hasChanges ? "block" : "none";
        });
}

/* ---------------- DRAG & DROP (FILES + FOLDERS) ---------------- */

const fileViewEl = document.getElementById("fileView");

async function traverseEntry(entry, base = "") {
    return new Promise(resolve => {
        if(entry.isFile) {
            entry.file(file => {
                file.relativePath = base + file.name;
                resolve([file]);
            });
        } else if(entry.isDirectory) {
            const reader = entry.createReader();
            reader.readEntries(async entries => {
                let files = [];
                for(const e of entries) {
                    files.push(...await traverseEntry(e, base + entry.name + "/"));
                }
                resolve(files);
            });
        }
    });
}

fileViewEl.addEventListener("dragover", e => {
    e.preventDefault();
    fileViewEl.classList.add("drag-hover");
});

fileViewEl.addEventListener("dragleave", e => {
    if(!fileViewEl.contains(e.relatedTarget)) {
        fileViewEl.classList.remove("drag-hover");
    }
});

fileViewEl.addEventListener("drop", async e => {
    e.preventDefault();
    fileViewEl.classList.remove("drag-hover");

    const items = e.dataTransfer.items;
    if(!items) return;

    let uploads = [];
    for(const item of items) {
        const entry = item.webkitGetAsEntry();
        if(entry) uploads.push(...await traverseEntry(entry));
    }

    if(!uploads.length) return;

    const form = new FormData();
    for(const f of uploads) {
        form.append("files", f, f.relativePath);
    }
    form.append("path", path);

    showLoader("Uploading files…");

    fetch("/api/upload", {
        method: "POST",
        body: form
    }).then(data => {
        setTimeout(hideLoader, 300);
        loadFiles();
    });
});

/* ---------------- KEYBOARD ---------------- */

const fileList = document.getElementById("fileList");

document.addEventListener("keydown", e => {
  if (!cloned || !rows.length) return;

  // ✅ ONLY allow keyboard actions when focus is inside file list
  if (!fileList.contains(document.activeElement)) return;

  if (e.key === "ArrowDown") {
    e.preventDefault();
    selectedIndex = Math.min(rows.length - 1, selectedIndex + 1);
    updateActiveRow();
  }

  if (e.key === "ArrowUp") {
    e.preventDefault();
    selectedIndex = Math.max(0, selectedIndex - 1);
    updateActiveRow();
  }

  if (e.key === "Enter") {
    e.preventDefault();
    rows[selectedIndex]?.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true })
    );
  }
});


document.addEventListener("click", () => {
    contextMenu.style.display = "none";
});

fetch("/api/config")
    .then(r => r.json())
    .then(cfg => {
        if(cfg.enforce_identity) {
            const authorFields = document.getElementById("authorFields");
            if(authorFields) {
                authorFields.style.display = "none";
            }
        }
    });