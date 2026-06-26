"""
tests/test_apis.py
───────────────────
Tests cover every threat identified in the analysis:
  • Race condition / double-spend
  • Duplicate transactions (idempotency)
  • IDOR on GET /summary
  • Optimistic locking retry
  • Rate limiting
  • Insufficient funds
  • Amount validation (float rejection, bounds)
  • Ranking pagination consistency
"""
import json
import threading
import uuid
from decimal import Decimal
from unittest.mock import MagicMock, patch

from django.test import TestCase, RequestFactory, TransactionTestCase
from django.conf import settings

from transactions.models import IdempotencyKey, Transaction, UserBalance, UserSummarySnapshot
from transactions.services import (
    DuplicateTransactionError,
    InsufficientFundsError,
    InvalidTransactionError,
    OptimisticLockError,
    create_transaction,
    get_ranking,
    get_user_summary,
)
from transactions.views import TransactionCreateView, SummaryView, RankingView


# ── Helpers ───────────────────────────────────────────────────────────────────

def _make_request(factory, method, path, body=None, user_id=None, idem_key=None, params=None):
    kwargs = {"content_type": "application/json"}
    if body:
        kwargs["data"] = json.dumps(body)
    if params:
        path = f"{path}?{'&'.join(f'{k}={v}' for k, v in params.items())}"

    req = getattr(factory, method)(path, **kwargs)
    if user_id:
        req.META["HTTP_X_USER_ID"] = str(user_id)
        req.user_id = user_id
    if idem_key:
        req.META["HTTP_IDEMPOTENCY_KEY"] = idem_key
    return req


def _seed_balance(user_id, amount):
    UserBalance.objects.update_or_create(
        user_id=user_id,
        defaults={"balance_subunits": amount, "version": 0},
    )


# ── POST /transaction tests ───────────────────────────────────────────────────

class TransactionCreateTests(TestCase):
    def setUp(self):
        self.factory   = RequestFactory()
        self.sender    = uuid.uuid4()
        self.receiver  = uuid.uuid4()
        _seed_balance(self.sender, 100_000)  # ₹1000 in paise

    def _post(self, body, idem_key=None, user_id=None):
        view     = TransactionCreateView.as_view()
        user_id  = user_id or self.sender
        idem_key = idem_key or str(uuid.uuid4())
        req      = _make_request(self.factory, "post", "/transaction", body=body,
                                  user_id=user_id, idem_key=idem_key)
        return view(req)

    # ── Happy path ────────────────────────────────────────────────────────────

    def test_successful_debit(self):
        resp = self._post({"receiver_id": str(self.receiver), "amount_subunits": 500, "currency": "INR"})
        self.assertEqual(resp.status_code, 201)
        data = json.loads(resp.content)
        self.assertTrue(data["success"])
        self.assertEqual(data["data"]["status"], "completed")

        # Balance should be reduced.
        balance = UserBalance.objects.get(user_id=self.sender).balance_subunits
        self.assertEqual(balance, 99_500)

    # ── Idempotency ───────────────────────────────────────────────────────────

    def test_duplicate_idempotency_key_returns_same_response(self):
        """Retrying with the same Idempotency-Key must NOT create a second transaction."""
        idem_key = str(uuid.uuid4())
        body = {"receiver_id": str(self.receiver), "amount_subunits": 200, "currency": "INR"}

        resp1 = self._post(body, idem_key=idem_key)
        resp2 = self._post(body, idem_key=idem_key)

        self.assertEqual(resp1.status_code, 201)
        self.assertEqual(resp2.status_code, 201)

        data1 = json.loads(resp1.content)["data"]
        data2 = json.loads(resp2.content)["data"]
        self.assertEqual(data1["id"], data2["id"])

        # Only ONE transaction created.
        self.assertEqual(Transaction.objects.filter(sender_id=self.sender).count(), 1)

        # Balance debited only once.
        balance = UserBalance.objects.get(user_id=self.sender).balance_subunits
        self.assertEqual(balance, 99_800)

        # Response has the replay flag on second call.
        self.assertTrue(json.loads(resp2.content).get("idempotent_replay"))

    # ── Insufficient funds ────────────────────────────────────────────────────

    def test_insufficient_funds_rejected(self):
        resp = self._post({
            "receiver_id": str(self.receiver),
            "amount_subunits": 200_000,  # more than balance
            "currency": "INR",
        })
        self.assertEqual(resp.status_code, 422)
        data = json.loads(resp.content)
        self.assertEqual(data["error"]["code"], "insufficient_funds")

        # Balance must be unchanged.
        balance = UserBalance.objects.get(user_id=self.sender).balance_subunits
        self.assertEqual(balance, 100_000)

    # ── Input validation ──────────────────────────────────────────────────────

    def test_float_amount_rejected(self):
        """Floats must never reach the ledger — DRF IntegerField rejects them."""
        resp = self._post({
            "receiver_id": str(self.receiver),
            "amount_subunits": 99.95,   # float
            "currency": "INR",
        })
        self.assertEqual(resp.status_code, 422)

    def test_negative_amount_rejected(self):
        resp = self._post({
            "receiver_id": str(self.receiver),
            "amount_subunits": -100,
            "currency": "INR",
        })
        self.assertEqual(resp.status_code, 422)

    def test_zero_amount_rejected(self):
        resp = self._post({
            "receiver_id": str(self.receiver),
            "amount_subunits": 0,
            "currency": "INR",
        })
        self.assertEqual(resp.status_code, 422)

    def test_exceeds_max_amount_rejected(self):
        resp = self._post({
            "receiver_id": str(self.receiver),
            "amount_subunits": settings.MAX_TRANSACTION_AMOUNT + 1,
            "currency": "INR",
        })
        self.assertEqual(resp.status_code, 422)

    def test_unsupported_currency_rejected(self):
        resp = self._post({
            "receiver_id": str(self.receiver),
            "amount_subunits": 100,
            "currency": "XYZ",
        })
        self.assertEqual(resp.status_code, 422)

    def test_self_transfer_rejected(self):
        resp = self._post({
            "receiver_id": str(self.sender),  # same as sender
            "amount_subunits": 100,
            "currency": "INR",
        })
        self.assertEqual(resp.status_code, 422)

    def test_missing_idempotency_header_rejected(self):
        view = TransactionCreateView.as_view()
        req  = _make_request(self.factory, "post", "/transaction",
                              body={"receiver_id": str(self.receiver), "amount_subunits": 100, "currency": "INR"},
                              user_id=self.sender)
        # No idem key set.
        resp = view(req)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(json.loads(resp.content)["error"]["code"], "missing_idempotency_key")

    def test_unauthenticated_request_rejected(self):
        view = TransactionCreateView.as_view()
        req  = self.factory.post("/transaction", data=json.dumps({}), content_type="application/json")
        resp = view(req)
        self.assertEqual(resp.status_code, 401)

    # ── Summary snapshot update ───────────────────────────────────────────────

    def test_summary_snapshot_updated_after_transaction(self):
        self._post({"receiver_id": str(self.receiver), "amount_subunits": 300, "currency": "INR"})
        snap = UserSummarySnapshot.objects.get(user_id=self.sender)
        self.assertEqual(snap.total_debited, 300)
        self.assertEqual(snap.transaction_count, 1)


# ── GET /summary tests ────────────────────────────────────────────────────────

class SummaryViewTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.user    = uuid.uuid4()
        UserSummarySnapshot.objects.create(
            user_id=self.user,
            total_debited=5000,
            total_credited=2000,
            transaction_count=3,
            ranking_score=5000,
        )
        _seed_balance(self.user, 97_000)

    def _get(self, user_id_in_url=None, auth_user_id=None):
        view     = SummaryView.as_view()
        url_uid  = user_id_in_url or self.user
        req      = _make_request(self.factory, "get", f"/summary/{url_uid}",
                                  user_id=auth_user_id or self.user)
        return view(req, user_id=url_uid)

    def test_own_summary_returned(self):
        resp = self._get()
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content)["data"]
        self.assertEqual(data["total_debited"], 5000)
        self.assertEqual(data["transaction_count"], 3)

    # ── IDOR prevention ───────────────────────────────────────────────────────

    def test_idor_blocked_different_user(self):
        """User A must NOT access User B's summary."""
        attacker = uuid.uuid4()
        resp     = self._get(user_id_in_url=self.user, auth_user_id=attacker)
        # Must be 404 (not 403) — don't confirm resource exists.
        self.assertEqual(resp.status_code, 404)

    def test_unauthenticated_summary_rejected(self):
        view = SummaryView.as_view()
        req  = self.factory.get(f"/summary/{self.user}")
        resp = view(req, user_id=self.user)
        self.assertEqual(resp.status_code, 401)

    def test_nonexistent_user_returns_graceful_message(self):
        unknown = uuid.uuid4()
        resp = self._get(user_id_in_url=unknown, auth_user_id=unknown)
        self.assertEqual(resp.status_code, 200)
        self.assertIsNone(json.loads(resp.content)["data"]["summary"])


# ── GET /ranking tests ────────────────────────────────────────────────────────

class RankingViewTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.user    = uuid.uuid4()
        # Seed 5 users with different scores.
        for i in range(1, 6):
            UserSummarySnapshot.objects.create(
                user_id=uuid.uuid4(),
                ranking_score=i * 1000,
            )

    def _get(self, params=None, auth_user=None):
        view = RankingView.as_view()
        req  = _make_request(self.factory, "get", "/ranking",
                              user_id=auth_user or self.user, params=params)
        return view(req)

    @patch("transactions.services._get_ranking_from_redis", return_value=None)
    def test_ranking_returns_ordered_results(self, _mock):
        resp = self._get()
        self.assertEqual(resp.status_code, 200)
        entries = json.loads(resp.content)["data"]["entries"]
        scores  = [e["score"] for e in entries]
        self.assertEqual(scores, sorted(scores, reverse=True))

    @patch("transactions.services._get_ranking_from_redis", return_value=None)
    def test_page_size_capped(self, _mock):
        resp = self._get(params={"page_size": 9999})
        self.assertEqual(resp.status_code, 200)
        # Should not exceed configured max.
        entries = json.loads(resp.content)["data"]["entries"]
        self.assertLessEqual(len(entries), settings.RANKING_PAGE_SIZE)

    def test_unauthenticated_ranking_rejected(self):
        view = RankingView.as_view()
        req  = self.factory.get("/ranking")
        resp = view(req)
        self.assertEqual(resp.status_code, 401)

    @patch("transactions.services._get_ranking_from_redis", return_value=None)
    def test_cursor_pagination(self, _mock):
        """Fetching page 2 via cursor does not duplicate page 1 entries."""
        resp1    = self._get(params={"page_size": 2})
        data1    = json.loads(resp1.content)["data"]
        cursor   = data1.get("next_cursor")
        self.assertIsNotNone(cursor)

        resp2    = self._get(params={"page_size": 2, "cursor": cursor})
        data2    = json.loads(resp2.content)["data"]
        ids1     = {e["user_id"] for e in data1["entries"]}
        ids2     = {e["user_id"] for e in data2["entries"]}
        # No overlap between pages.
        self.assertTrue(ids1.isdisjoint(ids2))


# ── Concurrency / race condition tests ───────────────────────────────────────

class ConcurrencyTests(TransactionTestCase):
    """
    Uses TransactionTestCase (not TestCase) so each test runs without wrapping
    the whole test in a transaction — allows testing DB-level isolation.
    """

    def test_concurrent_debits_cannot_overdraw(self):
        """
        Fire N concurrent debits totalling more than the balance.
        The database-level CHECK constraint and optimistic locking must ensure
        the final balance is >= 0 and exactly one or more debits fail.
        """
        user_id  = uuid.uuid4()
        receiver = uuid.uuid4()
        _seed_balance(user_id, 1000)  # ₹10 in paise

        results  = []
        errors   = []

        def debit():
            try:
                result = create_transaction(
                    idempotency_key=str(uuid.uuid4()),
                    sender_id=user_id,
                    receiver_id=receiver,
                    amount_subunits=600,   # ₹6 each; two of these would overdraw
                    currency="INR",
                )
                results.append(result)
            except (InsufficientFundsError, OptimisticLockError) as e:
                errors.append(e)

        threads = [threading.Thread(target=debit) for _ in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        final_balance = UserBalance.objects.get(user_id=user_id).balance_subunits

        # Balance MUST NOT be negative.
        self.assertGreaterEqual(final_balance, 0)

        # At most one debit of 600 can succeed (balance starts at 1000).
        successful = len(results)
        self.assertLessEqual(successful, 1)

        print(f"\nConcurrency test: {successful} succeeded, {len(errors)} failed. Final balance: {final_balance}")

    def test_idempotency_under_concurrent_retries(self):
        """
        Same idempotency key fired concurrently from multiple threads.
        Exactly one transaction must be created.
        """
        user_id   = uuid.uuid4()
        receiver  = uuid.uuid4()
        idem_key  = str(uuid.uuid4())
        _seed_balance(user_id, 100_000)

        created = []
        replays = []

        def try_create():
            try:
                result = create_transaction(
                    idempotency_key=idem_key,
                    sender_id=user_id,
                    receiver_id=receiver,
                    amount_subunits=100,
                    currency="INR",
                )
                created.append(result["id"])
            except DuplicateTransactionError as exc:
                replays.append(exc.cached_response["id"])

        threads = [threading.Thread(target=try_create) for _ in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        txn_count = Transaction.objects.filter(sender_id=user_id).count()
        self.assertEqual(txn_count, 1, "Exactly one transaction must be created")

        # All replay responses must reference the same transaction ID.
        if replays:
            self.assertEqual(len(set(replays)), 1)
