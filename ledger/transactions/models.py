"""
Models for the ledger system.

Schema overview
───────────────
┌─────────────┐       ┌──────────────┐       ┌───────────────────────┐
│    User     │──────▶│ UserBalance  │       │     Transaction       │
│  (identity) │       │ (live bal.)  │       │  (append-only ledger) │
└─────────────┘       └──────────────┘       └───────────────────────┘
       │                                               │
       ▼                                               │
┌──────────────────────┐                              │
│  UserSummarySnapshot │◀─────────────────────────────┘
│  (pre-aggregated)    │   updated atomically with every transaction
└──────────────────────┘

┌─────────────────┐
│  IdempotencyKey │  deduplicates retried POST /transaction calls
└─────────────────┘

Key design decisions
─────────────────────
1. Amounts stored as BigInteger (paise/cents) — no float, no precision drift.
2. UserBalance has a `version` column for optimistic locking.
3. IdempotencyKey deduplicates retried POST /transaction calls within 24 h.
4. UserSummarySnapshot is pre-aggregated — GET /summary never runs aggregates.
5. Transaction rows are append-only — full audit trail.
6. Ranking score is composite: volume + frequency + recency components.
"""
import uuid
from django.db import models
from django.utils import timezone


class User(models.Model):
    """
    Represents a participant in the ledger system.
    In a real system this would be backed by an auth service.
    """
    id         = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name       = models.CharField(max_length=128)
    email      = models.EmailField(unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.name} ({self.email})"


class Transaction(models.Model):
    class TransactionType(models.TextChoices):
        DEBIT  = "debit",  "Debit"
        CREDIT = "credit", "Credit"

    class Status(models.TextChoices):
        PENDING   = "pending",   "Pending"
        COMPLETED = "completed", "Completed"
        FAILED    = "failed",    "Failed"
        REVERSED  = "reversed",  "Reversed"

    id               = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    amount_subunits  = models.BigIntegerField()
    currency         = models.CharField(max_length=3, default="INR")
    transaction_type = models.CharField(max_length=10, choices=TransactionType.choices)
    status           = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    sender_id        = models.UUIDField(db_index=True)
    receiver_id      = models.UUIDField(db_index=True)
    sequence_number  = models.BigIntegerField()
    idempotency_key  = models.CharField(max_length=128, unique=True, db_index=True)
    reversal_of      = models.ForeignKey(
        "self", null=True, blank=True,
        on_delete=models.PROTECT,
        related_name="reversals",
    )
    metadata         = models.JSONField(default=dict, blank=True)
    created_at       = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=["sender_id",   "-created_at"]),
            models.Index(fields=["receiver_id", "-created_at"]),
            models.Index(fields=["sender_id",   "sequence_number"]),
        ]


class UserBalance(models.Model):
    user_id          = models.UUIDField(primary_key=True)
    balance_subunits = models.BigIntegerField(default=0)
    version          = models.PositiveBigIntegerField(default=0)
    updated_at       = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                check=models.Q(balance_subunits__gte=0),
                name="balance_non_negative",
            )
        ]


class IdempotencyKey(models.Model):
    key         = models.CharField(max_length=128, primary_key=True)
    user_id     = models.UUIDField(db_index=True)
    response    = models.JSONField()
    http_status = models.PositiveSmallIntegerField(default=200)
    created_at  = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [models.Index(fields=["user_id", "created_at"])]


class UserSummarySnapshot(models.Model):
    """
    Pre-aggregated summary, updated atomically with every transaction write.

    Ranking score is COMPOSITE (anti-manipulation):
        score = (total_volume * 0.6)
              + (transaction_count * 100 * 30)   <- frequency
              + recency_bonus                     <- 50k if active in 7d, 10k in 30d

    Using only volume rewards one giant tx.
    Using only count rewards micro-spam.
    The composite makes both strategies suboptimal.
    """
    user_id             = models.UUIDField(primary_key=True)
    total_debited       = models.BigIntegerField(default=0)
    total_credited      = models.BigIntegerField(default=0)
    transaction_count   = models.PositiveIntegerField(default=0)
    last_transaction_at = models.DateTimeField(null=True, blank=True)
    ranking_score       = models.BigIntegerField(default=0, db_index=True)
    updated_at          = models.DateTimeField(auto_now=True)

    @staticmethod
    def compute_ranking_score(total_debited: int, transaction_count: int, last_transaction_at) -> int:
        volume_component    = int(total_debited * 0.6)
        frequency_component = transaction_count * 100 * 30
        recency_bonus = 0
        if last_transaction_at:
            days_since = (timezone.now() - last_transaction_at).days
            if days_since <= 7:
                recency_bonus = 50_000
            elif days_since <= 30:
                recency_bonus = 10_000
        return volume_component + frequency_component + recency_bonus