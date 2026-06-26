"""
transactions/views.py — thin HTTP layer only.
Auth → Rate limit → Validate → Call service → Return JSON.
No business logic here.
"""
import json
import logging
import uuid

from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse
from django.views import View

from .serializers import (
    RankingQuerySerializer,
    TransactionCreateSerializer,
    TransactionHistoryQuerySerializer,
    UserCreateSerializer,
)
from .services import (
    DuplicateTransactionError,
    InsufficientFundsError,
    InvalidTransactionError,
    OptimisticLockError,
    create_transaction,
    create_user,
    get_ranking,
    get_transaction_history,
    get_user_summary,
    health_check,
    list_users,
    seed_demo_data,
)

logger = logging.getLogger(__name__)


# ── Rate limiter (Redis sliding window counter) ───────────────────────────────

def _rate_limit(key: str, limit: int, window: int) -> bool:
    count = cache.get(key, 0)
    if count >= limit:
        return False
    if count == 0:
        cache.set(key, 1, timeout=window)
    else:
        cache.incr(key)
    return True


# ── Auth helper — replace with real JWT middleware in production ──────────────

def _get_user_id(request) -> uuid.UUID:
    """
    Reads user identity from request.user_id (set by auth middleware)
    or falls back to the X-User-ID header for demo/testing purposes.
    """
    uid = getattr(request, "user_id", None)
    if uid:
        return uuid.UUID(str(uid))
    raw = request.headers.get("X-User-ID", "").strip()
    if not raw:
        raise ValueError("Unauthenticated")
    return uuid.UUID(raw)


# ── Base view ─────────────────────────────────────────────────────────────────

class BaseView(View):
    @staticmethod
    def ok(data, status=200):
        return JsonResponse({"success": True, "data": data}, status=status)

    @staticmethod
    def err(message, status=400, code="error"):
        return JsonResponse({"success": False, "error": {"code": code, "message": message}}, status=status)

    @staticmethod
    def parse_body(request):
        try:
            return json.loads(request.body), None
        except (json.JSONDecodeError, UnicodeDecodeError):
            return None, "Invalid JSON body."


# ── GET /health ───────────────────────────────────────────────────────────────

class HealthView(BaseView):
    def get(self, request):
        result = health_check()
        status = 200 if result["status"] == "ok" else 503
        return self.ok(result, status=status)


# ── POST /users  /  GET /users ────────────────────────────────────────────────

class UserListCreateView(BaseView):
    def get(self, request):
        return self.ok(list_users())

    def post(self, request):
        body, err = self.parse_body(request)
        if err:
            return self.err(err)

        s = UserCreateSerializer(data=body)
        if not s.is_valid():
            return self.err(str(s.errors), status=422, code="validation_error")

        try:
            user = create_user(**s.validated_data)
            return self.ok(user, status=201)
        except InvalidTransactionError as exc:
            return self.err(str(exc), status=409, code="duplicate_email")
        except Exception as exc:
            logger.exception("POST /users error: %s", exc)
            return self.err("Internal server error.", status=500)


# ── POST /transaction ─────────────────────────────────────────────────────────

class TransactionCreateView(BaseView):
    RATE_LIMIT  = 30
    RATE_WINDOW = 60

    def post(self, request):
        # Auth
        try:
            sender_id = _get_user_id(request)
        except (ValueError, AttributeError):
            return self.err("Authentication required. Pass X-User-ID header.", status=401, code="unauthenticated")

        # Rate limit
        if not _rate_limit(f"rl:tx:{sender_id}", self.RATE_LIMIT, self.RATE_WINDOW):
            return self.err(f"Rate limit: max {self.RATE_LIMIT} transactions/min.", status=429, code="rate_limited")

        # Idempotency key (required)
        idem_key = request.headers.get("Idempotency-Key", "").strip()
        if not idem_key:
            return self.err("Idempotency-Key header is required.", status=400, code="missing_idempotency_key")
        if len(idem_key) > 128:
            return self.err("Idempotency-Key must be ≤ 128 characters.", status=400)

        # Parse + validate
        body, err = self.parse_body(request)
        if err:
            return self.err(err)

        s = TransactionCreateSerializer(data=body)
        if not s.is_valid():
            return self.err(str(s.errors), status=422, code="validation_error")

        d = s.validated_data

        try:
            result = create_transaction(
                idempotency_key=idem_key,
                sender_id=sender_id,
                receiver_id=d["receiver_id"],
                amount_subunits=d["amount_subunits"],
                currency=d["currency"],
                transaction_type=d["transaction_type"],
                metadata={"note": d.get("note", "")},
            )
            return self.ok(result, status=201)

        except DuplicateTransactionError as exc:
            return JsonResponse(
                {"success": True, "data": exc.cached_response, "idempotent_replay": True},
                status=exc.http_status,
            )
        except InsufficientFundsError:
            return self.err("Insufficient funds.", status=422, code="insufficient_funds")
        except InvalidTransactionError as exc:
            return self.err(str(exc), status=422, code="invalid_transaction")
        except OptimisticLockError:
            return self.err("High contention — please retry.", status=503, code="contention")
        except Exception as exc:
            logger.exception("POST /transaction error: %s", exc)
            return self.err("Internal server error.", status=500)


# ── GET /summary/:userId ──────────────────────────────────────────────────────

class SummaryView(BaseView):
    RATE_LIMIT  = 60
    RATE_WINDOW = 60

    def get(self, request, user_id: uuid.UUID):
        try:
            requesting_user = _get_user_id(request)
        except (ValueError, AttributeError):
            return self.err("Authentication required.", status=401, code="unauthenticated")

        # IDOR prevention — return 404, not 403 (don't confirm resource exists)
        if requesting_user != user_id:
            return self.err("Not found.", status=404, code="not_found")

        if not _rate_limit(f"rl:summary:{requesting_user}", self.RATE_LIMIT, self.RATE_WINDOW):
            return self.err("Rate limit exceeded.", status=429, code="rate_limited")

        try:
            return self.ok(get_user_summary(user_id=user_id, requesting_user_id=requesting_user))
        except PermissionError:
            return self.err("Not found.", status=404, code="not_found")
        except Exception as exc:
            logger.exception("GET /summary error: %s", exc)
            return self.err("Internal server error.", status=500)


# ── GET /transactions/:userId ─────────────────────────────────────────────────

class TransactionHistoryView(BaseView):
    def get(self, request, user_id: uuid.UUID):
        try:
            requesting_user = _get_user_id(request)
        except (ValueError, AttributeError):
            return self.err("Authentication required.", status=401, code="unauthenticated")

        if requesting_user != user_id:
            return self.err("Not found.", status=404, code="not_found")

        qs = TransactionHistoryQuerySerializer(data=request.GET)
        if not qs.is_valid():
            return self.err(str(qs.errors), status=422)

        return self.ok(get_transaction_history(
            user_id=user_id,
            page=qs.validated_data["page"],
            page_size=qs.validated_data["page_size"],
        ))


# ── GET /ranking ──────────────────────────────────────────────────────────────

class RankingView(BaseView):
    RATE_LIMIT  = 120
    RATE_WINDOW = 60

    def get(self, request):
        try:
            _get_user_id(request)
        except (ValueError, AttributeError):
            return self.err("Authentication required.", status=401, code="unauthenticated")

        ip     = request.META.get("HTTP_X_FORWARDED_FOR", request.META.get("REMOTE_ADDR", "unknown"))
        if not _rate_limit(f"rl:ranking:{ip}", self.RATE_LIMIT, self.RATE_WINDOW):
            return self.err("Rate limit exceeded.", status=429, code="rate_limited")

        qs = RankingQuerySerializer(data=request.GET)
        if not qs.is_valid():
            return self.err(str(qs.errors), status=422)

        d = qs.validated_data
        try:
            return self.ok(get_ranking(cursor=d.get("cursor"), page_size=d.get("page_size", 50)))
        except Exception as exc:
            logger.exception("GET /ranking error: %s", exc)
            return self.err("Internal server error.", status=500)


# ── POST /seed ────────────────────────────────────────────────────────────────

class SeedView(BaseView):
    """
    Creates demo users and transactions so evaluators can immediately see
    populated data across all APIs without manual setup.
    """
    def post(self, request):
        try:
            result = seed_demo_data()
            return self.ok(result, status=201)
        except Exception as exc:
            logger.exception("POST /seed error: %s", exc)
            return self.err("Seed failed.", status=500)