# -------- Base image --------
FROM python:3.12-slim-bookworm

# -------- Environment --------
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH="/opt/venv/bin:$PATH"

# -------- System deps --------
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

# -------- App user --------
RUN useradd \
    --create-home \
    --home-dir /home/gitdrive \
    --shell /usr/sbin/nologin \
    --uid 10001 \
    gitdrive

# -------- Workdir --------
WORKDIR /opt/git_drive

# -------- Python deps (cached layer) --------
COPY requirements.txt .
RUN python -m venv /opt/venv \
    && pip install --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt

# -------- App code --------
COPY . .

# -------- Permissions --------
RUN chown -R gitdrive:gitdrive /opt/git_drive /opt/venv

# -------- Drop privileges --------
USER gitdrive

# -------- Create repo dir (owned by gitdrive) --------
RUN mkdir -p /opt/git_drive/repo

# -------- Fix Git dubious ownership --------
RUN git config --global --add safe.directory /opt/git_drive/repo

# -------- Expose --------
EXPOSE 8000

# -------- Run --------
CMD ["gunicorn", \
     "--workers", "4", \
     "--threads", "2", \
     "--bind", "0.0.0.0:8000", \
     "server:app"]
