"""
Production-hardened Django settings for the ledger service.
"""
import os
import sys
from decimal import Decimal

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(BASE_DIR, ".env"))
IS_TESTING = "test" in sys.argv
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "change-me-in-production")
DEBUG = os.environ.get("DEBUG", "false").lower() == "true"

ALLOWED_HOSTS = os.getenv(
    "ALLOWED_HOSTS",
    "localhost,127.0.0.1"
).split(",")

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.staticfiles",
    "transactions",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "ledger.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [os.path.join(BASE_DIR, "templates")],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": []},
    },
]

STATIC_URL = "/static/"
STATICFILES_DIRS = [os.path.join(BASE_DIR, "static")]

# ── Database ──────────────────────────────────────────────────────────────────
# Neon: set DATABASE_URL to the pooled connection string from the Neon dashboard.
# Local fallback: individual DB_* variables.
if IS_TESTING:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": os.path.join(BASE_DIR, "test_db.sqlite3"),
        }
    }
elif os.environ.get("DATABASE_URL"):
    DATABASES = {
        "default": dj_database_url.config(
            conn_max_age=60,
            ssl_require=True,
        )
    }
    DATABASES["default"].setdefault(
        "OPTIONS", {"options": "-c statement_timeout=5000"}
    )
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.environ.get("DB_NAME", "ledger"),
            "USER": os.environ.get("DB_USER", "ledger"),
            "PASSWORD": os.environ.get("DB_PASSWORD", ""),
            "HOST": os.environ.get("DB_HOST", "127.0.0.1"),
            "PORT": os.environ.get("DB_PORT", "5432"),
            "CONN_MAX_AGE": 60,
            "OPTIONS": {"options": "-c statement_timeout=5000"},
        }
    }

# ── Redis / Caching ───────────────────────────────────────────────────────────
# Upstash: use the rediss:// URL from the Upstash dashboard (TLS required).
REDIS_URL = os.environ.get("REDIS_URL", "redis://127.0.0.1:6379/0")

if IS_TESTING:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "ledger-test-cache",
            "TIMEOUT": 60,
        }
    }
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_URL,
            "TIMEOUT": 60,              # default TTL — individual views override as needed
        }
    }

# ── Rate-limiting (django-ratelimit) ─────────────────────────────────────────
# POST /transaction  → 30 requests / minute per authenticated user
# GET  /summary      → 60 requests / minute per user
# GET  /ranking      → 120 requests / minute (shared, less sensitive)
RATELIMIT_USE_CACHE = "default"

# ── Currency precision ────────────────────────────────────────────────────────
# Amounts are stored as integer PAISE (100 paise = ₹1).
# All arithmetic uses Python Decimal, never float.
CURRENCY_SUBUNIT = 100            # divide stored int by this to display
MIN_TRANSACTION_AMOUNT = 1        # 1 paise minimum
MAX_TRANSACTION_AMOUNT = 10_000_000_00  # ₹1 crore in paise

# ── Ranking cache ─────────────────────────────────────────────────────────────
RANKING_CACHE_TTL   = 30          # seconds — accept slight staleness
RANKING_PAGE_SIZE   = 50          # max rows per page

# ── Summary cache ─────────────────────────────────────────────────────────────
SUMMARY_CACHE_TTL   = 10          # short — near-real-time feel
SUMMARY_CACHE_JITTER = 5          # random 0-5s added to avoid stampede

# ── Idempotency key ───────────────────────────────────────────────────────────
IDEMPOTENCY_TTL     = 86_400      # 24 h — deduplicate retries within this window

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True