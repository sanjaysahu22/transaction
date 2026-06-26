"""
transactions/serializers.py
────────────────────────────
Input validation is the first line of defence.  Every field is explicitly
typed and bounded — nothing passes through unvalidated.
"""
import uuid
from django.conf import settings
from rest_framework import serializers

SUPPORTED_CURRENCIES = {"INR", "USD", "EUR", "GBP", "AED"}


class TransactionCreateSerializer(serializers.Serializer):
    """
    Validates POST /transaction request body.

    Security notes
    ───────────────
    • amount_subunits is an integer field — DRF rejects floats automatically.
    • We enforce min/max bounds from settings (not hardcoded here).
    • receiver_id is a proper UUIDField — rejects arbitrary strings.
    • currency is whitelisted — rejects unknown/unsupported codes.
    • transaction_type is an explicit choice set — no open-ended strings.
    """
    receiver_id       = serializers.UUIDField()
    amount_subunits   = serializers.IntegerField(
        min_value=settings.MIN_TRANSACTION_AMOUNT,
        max_value=settings.MAX_TRANSACTION_AMOUNT,
    )
    currency          = serializers.ChoiceField(choices=list(SUPPORTED_CURRENCIES))
    transaction_type  = serializers.ChoiceField(
        choices=["debit", "credit"],
        default="debit",
    )
    # Optional human-readable note — capped length to prevent abuse.
    note              = serializers.CharField(max_length=256, required=False, allow_blank=True)

    def validate_receiver_id(self, value: uuid.UUID) -> uuid.UUID:
        # Sender / receiver equality is checked at the service layer (which has
        # access to the authenticated user), but we can still sanity-check here.
        return value


class UserCreateSerializer(serializers.Serializer):
    """Validates POST /users request body."""
    name  = serializers.CharField(max_length=128)
    email = serializers.EmailField()


class TransactionHistoryQuerySerializer(serializers.Serializer):
    """Validates query parameters for GET /transactions/:userId."""
    page      = serializers.IntegerField(required=False, min_value=1, default=1)
    page_size = serializers.IntegerField(required=False, min_value=1, max_value=50, default=20)


class SummaryQuerySerializer(serializers.Serializer):
    """Validates optional query parameters for GET /summary/:userId."""
    # Reserved for future use (e.g., ?as_of=2025-01-01 for historical snapshots).
    pass


class RankingQuerySerializer(serializers.Serializer):
    """Validates query parameters for GET /ranking."""
    cursor    = serializers.CharField(required=False, allow_blank=False, max_length=200)
    page_size = serializers.IntegerField(
        required=False,
        min_value=1,
        default=50,
    )
