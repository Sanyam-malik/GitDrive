import io
import mimetypes
import os
import shutil
import threading
import zipfile

from flask import Flask, request, jsonify, send_from_directory, abort, send_file
from git import Repo

import encryption

# ---------------- CONFIG ----------------

APP_ROOT = os.path.abspath(".")
REPO_DIR = os.path.join(APP_ROOT, "repo")

os.makedirs(REPO_DIR, exist_ok=True)

app = Flask(__name__)

repo_lock = threading.RLock()

def env_bool(name: str, default=False):
    return os.getenv(name, str(default)).lower() in ("1", "true", "yes", "on")

GIT_ENFORCE_DEFAULTS = env_bool("GIT_ENFORCE_DEFAULTS", False)
DEFAULT_GIT_NAME = os.getenv("GIT_DEFAULT_NAME")
DEFAULT_GIT_EMAIL = os.getenv("GIT_DEFAULT_EMAIL")

# ---------------- HELPERS ----------------

def safe_path(path: str) -> str:
    full = os.path.abspath(os.path.join(REPO_DIR, path))
    if not full.startswith(REPO_DIR):
        raise ValueError("Invalid path")
    return full


def wipe_repo_dir(path):
    for entry in os.listdir(path):
        full = os.path.join(path, entry)
        try:
            if os.path.isdir(full) and not os.path.islink(full):
                shutil.rmtree(full)
            else:
                os.remove(full)
        except FileNotFoundError:
            pass


def get_repo():
    git_dir = os.path.join(REPO_DIR, ".git")
    if not os.path.isdir(git_dir):
        return None
    try:
        return Repo(REPO_DIR)
    except Exception:
        return None


def set_git_identity(repo, name, email):
    with repo.config_writer() as cw:
        cw.set_value("user", "name", name)
        cw.set_value("user", "email", email)

# ---------------- GIT OPS ----------------

def clone_repo(url, username=None, password=None, git_name=None, git_email=None):
    with repo_lock:
        wipe_repo_dir(REPO_DIR)

        if username and password:
            url = url.replace("https://", f"https://{username}:{password}@")

        Repo.clone_from(url, REPO_DIR)

        repo = get_repo()
        if not repo:
            raise RuntimeError("Clone failed")

        name = git_name or DEFAULT_GIT_NAME
        email = git_email or DEFAULT_GIT_EMAIL
        if name and email:
            set_git_identity(repo, name, email)


def git_add_file(path):
    with repo_lock:
        repo = get_repo()
        if repo:
            repo.git.add(path)

def git_add_files(paths: list[str]):
    if not paths:
        return

    with repo_lock:
        repo = get_repo()
        if not repo:
            return

        clean = []
        for p in paths:
            try:
                clean.append(p)
            except Exception:
                # skip missing / invalid paths safely
                continue

        if clean:
            # ✅ ONE git process, ONE index lock
            repo.git.add(*clean)

def git_commit_push(message):
    with repo_lock:
        repo = get_repo()
        if not repo:
            return

        repo.git.add(A=True)
        if repo.is_dirty():
            repo.index.commit(message)
            repo.remotes.origin.push()


def git_revert_file(path):
    with repo_lock:
        repo = get_repo()
        if not repo:
            return

        full = safe_path(path)

        if path in repo.untracked_files:
            if os.path.isdir(full):
                shutil.rmtree(full)
            elif os.path.exists(full):
                os.remove(full)
            return

        try:
            repo.git.restore("--staged", "--worktree", "--", path)
        except Exception:
            pass

def git_file_mtime(rel_path):

    with repo_lock:
        repo = get_repo()
        if not repo:
            return

        try:
            commit = next(repo.iter_commits(paths=rel_path, max_count=1))
            return commit.committed_date
        except StopIteration:
            return None


# ---------------- API ----------------

@app.route("/api/clone", methods=["POST"])
def api_clone():
    data = request.json
    clone_repo(
        data["url"],
        data.get("username"),
        data.get("password"),
        data.get("git_name"),
        data.get("git_email"),
    )
    return jsonify({"status": "ok"})


@app.route("/api/git/add", methods=["POST"])
def api_git_add():
    path = request.json.get("path")
    if not path:
        abort(400)
    git_add_file(path)
    return jsonify({"status": "ok"})


@app.route("/api/git/revert", methods=["POST"])
def api_git_revert():
    path = request.json.get("path")
    if not path:
        abort(400)
    git_revert_file(path)
    return jsonify({"status": "ok"})


@app.route("/api/commit", methods=["POST"])
def api_commit():
    git_commit_push(request.json.get("message", "Update"))
    return jsonify({"status": "ok"})


@app.route("/api/status", methods=["GET"])
def api_status():
    with repo_lock:
        repo = get_repo()
        if not repo:
            return jsonify({})

        status = {
            "modified": [],
            "added": [],
            "deleted": [],
            "untracked": []
        }

        try:
            raw = repo.git.status("--porcelain", "-z")
            output = [e for e in raw.split("\x00") if e.strip()]

            for line in output:
                x = line[0]  # index status
                y = line[1]  # working tree status

                path = line[3:].strip()

                # Unquote paths like "Async Tasks.png"
                if path.startswith('"') and path.endswith('"'):
                    path = path[1:-1]

                if x == "A":
                    status["added"].append(path)
                elif x == "D" or y == "D":
                    status["deleted"].append(path)
                elif x == "M" or y == "M":
                    status["modified"].append(path)
                elif x == "?" and y == "?":
                    status["untracked"].append(path)

        except Exception as e:
            print("status error:", e)

        return jsonify(status)


# ---------------- FILE API ----------------

@app.route("/api/list", methods=["GET"])
def api_list():
    path = request.args.get("path", "")
    full = safe_path(path)

    if not os.path.exists(full):
        return jsonify([])

    encrypted_repo = encryption.is_encrypted_repo(REPO_DIR)

    items = []
    for name in os.listdir(full):
        # Hide encryption metadata
        if encrypted_repo and name in (".gdrive",):
            continue

        p = os.path.join(full, name)
        is_dir = os.path.isdir(p)

        # In encrypted repo, only expose *.gdr as logical files
        if encrypted_repo and not is_dir:
            if not name.endswith(encryption.ENCRYPTED_EXT):
                continue
            logical_name = encryption.to_logical_name(name)
        else:
            logical_name = name

        stat = os.stat(p)
        git_time = git_file_mtime(p)

        items.append({
            "name": logical_name,
            "is_dir": is_dir,
            "size": 0 if is_dir else stat.st_size,
            "mtime": git_time if git_time is not None else int(stat.st_mtime),
        })

    return jsonify(items)



@app.route("/api/upload", methods=["POST"])
def api_upload():
    base_path = request.form.get("path", "")

    if base_path.startswith(".git"):
        abort(403)

    encrypted_repo = encryption.is_encrypted_repo(REPO_DIR)

    for f in request.files.getlist("files"):
        logical_name = f.filename

        if encrypted_repo:
            if logical_name.endswith(encryption.ENCRYPTED_EXT):
                abort(400, "Upload must use logical filename, not .gdr")

            disk_path = encryption.to_disk_name(
                os.path.join(base_path, logical_name)
            )
            data = encryption.encrypt_bytes(REPO_DIR, f.read())
        else:
            disk_path = os.path.join(base_path, logical_name)
            data = f.read()

        full = safe_path(disk_path)
        os.makedirs(os.path.dirname(full), exist_ok=True)

        # Atomic write
        tmp = full + ".tmp"
        with open(tmp, "wb") as out:
            out.write(data)
        os.replace(tmp, full)

    return jsonify({"status": "ok"})



@app.route("/api/rename", methods=["POST"])
def api_rename():
    data = request.json
    if not data or "src" not in data or "dst" not in data:
        abort(400)

    src_logical = data["src"]
    dst_logical = data["dst"]

    encrypted_repo = encryption.is_encrypted_repo(REPO_DIR)

    # Decide disk paths
    if encrypted_repo:
        src_disk = encryption.to_disk_name(src_logical)
        dst_disk = dst_logical
        if not dst_disk.endswith(encryption.ENCRYPTED_EXT):
            dst_disk += encryption.ENCRYPTED_EXT
    else:
        src_disk = src_logical
        dst_disk = dst_logical

    src = safe_path(src_disk)
    dst = safe_path(dst_disk)

    os.makedirs(os.path.dirname(dst), exist_ok=True)
    os.rename(src, dst)

    return jsonify({"status": "ok"})



@app.route("/api/delete", methods=["POST"])
def api_delete():
    data = request.json
    if not data or "path" not in data:
        abort(400)

    logical = data["path"]
    encrypted_repo = encryption.is_encrypted_repo(REPO_DIR)

    # Decide disk path
    if encrypted_repo:
        disk_path = encryption.to_disk_name(logical)
    else:
        disk_path = logical

    full = safe_path(disk_path)

    if os.path.isdir(full):
        shutil.rmtree(full)
    elif os.path.exists(full):
        os.remove(full)

    return jsonify({"status": "ok"})



@app.route("/api/file")
def api_file():
    path = request.args.get("path")
    if not path:
        abort(400)

    # Decide disk path
    if encryption.is_encrypted_repo(REPO_DIR):
        disk_path = encryption.to_disk_name(path)
        full = safe_path(disk_path)

        with open(full, "rb") as f:
            data = encryption.decrypt_bytes(REPO_DIR, f.read())

        mime, _ = mimetypes.guess_type(path)
        return send_file(
            io.BytesIO(data),
            mimetype=mime,
            download_name=os.path.basename(path),
        )
    else:
        full = safe_path(path)
        mime, _ = mimetypes.guess_type(full)
        return send_file(full, mimetype=mime)



@app.route("/api/download")
def api_download():
    path = request.args.get("path")
    full = safe_path(path)

    if os.path.isfile(full):
        mime, _ = mimetypes.guess_type(full)
        return send_file(
            full,
            mimetype=mime,
            as_attachment=True,
            download_name=os.path.basename(full)
        )

    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zipf:
        for root, _, files in os.walk(full):
            for file in files:
                abs_path = os.path.join(root, file)
                zipf.write(abs_path, os.path.relpath(abs_path, full))

    zip_buffer.seek(0)
    return send_file(
        zip_buffer,
        mimetype="application/zip",
        as_attachment=True,
        download_name=f"{os.path.basename(full) or 'root'}.zip"
    )

@app.route("/api/config")
def api_config():
    return jsonify({"enforce_identity": GIT_ENFORCE_DEFAULTS})

@app.route("/api/repo/info", methods=["GET"])
def api_repo_info():
    return jsonify({
        "encrypted": encryption.is_encrypted_repo(REPO_DIR)
    })

@app.route("/api/git/bulk/add", methods=["POST"])
def api_git_add_bulk():
    data = request.json or {}
    paths = data.get("paths", [])

    if not isinstance(paths, list):
        abort(400)

    git_add_files(paths)
    return jsonify({"status": "ok"})

@app.route("/api/save", methods=["POST"])
def api_save():
    data = request.json
    path = data.get("path")
    content = data.get("content")

    if not path or content is None:
        abort(400)

    if path.startswith(".git"):
        abort(403)

    # Decide disk path
    if encryption.is_encrypted_repo(REPO_DIR):
        disk_path = encryption.to_disk_name(path)
        data_bytes = encryption.encrypt_bytes(
            REPO_DIR, content.encode("utf-8")
        )
    else:
        disk_path = path
        data_bytes = content.encode("utf-8")

    full = safe_path(disk_path)
    os.makedirs(os.path.dirname(full), exist_ok=True)

    # Atomic write
    tmp = full + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data_bytes)
    os.replace(tmp, full)

    return jsonify({"status": "ok"})

@app.route("/api/repo/encrypt", methods=["POST"])
def api_encrypt_repo():
    encryption.convert_repo_to_encrypted(REPO_DIR)

    repo = get_repo()
    repo.git.add(A=True)
    repo.index.commit("Convert repository to encrypted repository")
    repo.remotes.origin.push()

    return jsonify({"status": "encrypted"})


@app.route("/api/repo/decrypt", methods=["POST"])
def api_decrypt_repo():
    encryption.convert_repo_to_normal(REPO_DIR)

    repo = get_repo()
    repo.git.add(A=True)
    repo.index.commit("Convert encrypted repository to plain repository")
    repo.remotes.origin.push()

    return jsonify({"status": "decrypted"})

# ---------------- UI ----------------

@app.route("/")
def index():
    return send_from_directory("static", "index.html")


@app.route("/<path:p>")
def static_files(p):
    return send_from_directory("static", p)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
