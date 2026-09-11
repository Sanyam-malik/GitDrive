import os
import json
import base64

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ENCRYPTED_EXT = ".gdr"
GDRIVE_FILE = ".gdrive"

SERVER_MASTER_KEY = os.getenv("SERVER_MASTER_KEY", 'QZ3f9cD2xA6B7N4Wm8KpR0VYtJHqL5sE1UoI9ZCwFTr')
if not SERVER_MASTER_KEY:
    raise RuntimeError("SERVER_MASTER_KEY env var is required")

SERVER_MASTER_KEY = SERVER_MASTER_KEY.encode()


# ---------- PATH HELPERS ----------

def to_disk_name(path: str) -> str:
    return path if path.endswith(ENCRYPTED_EXT) else path + ENCRYPTED_EXT


def to_logical_name(name: str) -> str:
    return name[:-len(ENCRYPTED_EXT)] if name.endswith(ENCRYPTED_EXT) else name


def gdrive_path(repo_dir: str) -> str:
    return os.path.join(repo_dir, GDRIVE_FILE)


# ---------- ENCRYPTION STATE ----------

def is_encrypted_repo(repo_dir: str) -> bool:
    gdrive = gdrive_path(repo_dir)
    if not os.path.isfile(gdrive):
        return False

    for root, dirs, files in os.walk(repo_dir):
        if ".git" in dirs:
            dirs.remove(".git")

        for f in files:
            if f == GDRIVE_FILE:
                continue
            if not f.endswith(ENCRYPTED_EXT):
                return False

    return True


# ---------- CRYPTO CORE ----------

def derive_wrap_key(repo_key: bytes) -> bytes:
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b"gdrive-dek-wrap",
    ).derive(repo_key + SERVER_MASTER_KEY)


def init_repo_encryption(repo_dir: str):
    """
    Creates .gdrive at repo root (safe to commit)
    """
    repo_key = os.urandom(32)
    dek = Fernet.generate_key()

    wrap_key = derive_wrap_key(repo_key)
    aes = AESGCM(wrap_key)
    nonce = os.urandom(12)

    encrypted_dek = aes.encrypt(nonce, dek, None)

    meta = {
        "version": 1,
        "repo_key": base64.b64encode(repo_key).decode(),
        "nonce": base64.b64encode(nonce).decode(),
        "encrypted_dek": base64.b64encode(encrypted_dek).decode(),
    }

    with open(gdrive_path(repo_dir), "w") as f:
        json.dump(meta, f, indent=2)


def load_fernet(repo_dir: str):
    path = gdrive_path(repo_dir)
    if not os.path.exists(path):
        return None

    with open(path) as f:
        meta = json.load(f)

    repo_key = base64.b64decode(meta["repo_key"])
    nonce = base64.b64decode(meta["nonce"])
    encrypted_dek = base64.b64decode(meta["encrypted_dek"])

    wrap_key = derive_wrap_key(repo_key)
    dek = AESGCM(wrap_key).decrypt(nonce, encrypted_dek, None)

    return Fernet(dek)


# ---------- PUBLIC API ----------

def encrypt_bytes(repo_dir: str, data: bytes) -> bytes:
    if not is_encrypted_repo(repo_dir):
        return data
    return load_fernet(repo_dir).encrypt(data)


def decrypt_bytes(repo_dir: str, data: bytes) -> bytes:
    if not is_encrypted_repo(repo_dir):
        return data
    return load_fernet(repo_dir).decrypt(data)

def convert_repo_to_normal(repo_dir: str):
    """
    Convert an encrypted repo back to a normal plaintext repo.

    Rules:
    - Repo MUST be encrypted
    - Decrypt all *.gdr files
    - Restore original filenames
    - Remove .gdrive
    - Skip .git directory
    """

    # --- Safety checks ---
    if not is_encrypted_repo(repo_dir):
        raise RuntimeError("Repo is not encrypted")

    fernet = load_fernet(repo_dir)
    if not fernet:
        raise RuntimeError("Failed to load encryption key")

    # Walk repo and decrypt files
    for root, dirs, files in os.walk(repo_dir):
        # Never touch git internals
        if ".git" in dirs:
            dirs.remove(".git")

        for name in files:
            if not name.endswith(ENCRYPTED_EXT):
                continue

            src_path = os.path.join(root, name)
            dst_path = os.path.join(root, to_logical_name(name))
            tmp_path = dst_path + ".tmp"

            # Decrypt file
            with open(src_path, "rb") as f:
                encrypted = f.read()

            plaintext = fernet.decrypt(encrypted)

            # Atomic write
            with open(tmp_path, "wb") as f:
                f.write(plaintext)

            os.replace(tmp_path, dst_path)
            os.remove(src_path)

    # Remove encryption metadata
    gdrive = gdrive_path(repo_dir)
    if os.path.exists(gdrive):
        os.remove(gdrive)

    # Final integrity check
    if is_encrypted_repo(repo_dir):
        raise RuntimeError("Decryption verification failed")

def convert_repo_to_encrypted(repo_dir: str):
    """
    Convert a plaintext repo into an encrypted repo.

    Rules:
    - Repo must NOT already be encrypted
    - Creates .gdrive
    - Encrypts all files into *.gdr
    - Deletes plaintext originals
    - Skips .git directory
    """

    # --- Safety checks ---
    if is_encrypted_repo(repo_dir):
        raise RuntimeError("Repo is already encrypted")

    # Initialize encryption metadata (.gdrive)
    init_repo_encryption(repo_dir)

    fernet = load_fernet(repo_dir)
    if not fernet:
        raise RuntimeError("Failed to initialize encryption")

    # Walk repo and encrypt files
    for root, dirs, files in os.walk(repo_dir):
        # Never touch git internals
        if ".git" in dirs:
            dirs.remove(".git")

        for name in files:
            # Skip encryption metadata
            if name == GDRIVE_FILE:
                continue

            src_path = os.path.join(root, name)

            # Skip already encrypted files (paranoia-safe)
            if name.endswith(ENCRYPTED_EXT):
                continue

            # Encrypt file
            with open(src_path, "rb") as f:
                plaintext = f.read()

            encrypted = fernet.encrypt(plaintext)

            dst_path = src_path + ENCRYPTED_EXT
            tmp_path = dst_path + ".tmp"

            # Atomic write
            with open(tmp_path, "wb") as f:
                f.write(encrypted)

            os.replace(tmp_path, dst_path)
            os.remove(src_path)

    # Final integrity check
    if not is_encrypted_repo(repo_dir):
        raise RuntimeError("Encryption verification failed")

