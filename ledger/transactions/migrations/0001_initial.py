"""
Initial migration — creates all tables with correct constraints and indexes.
"""
import django.db.models.deletion
import django.utils.timezone
import uuid
from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True
    dependencies = []

    operations = [
        # ── UserBalance ───────────────────────────────────────────────────────
        migrations.CreateModel(
            name="UserBalance",
            fields=[
                ("user_id",          models.UUIDField(primary_key=True, serialize=False)),
                ("balance_subunits",  models.BigIntegerField(default=0)),
                ("version",          models.PositiveBigIntegerField(default=0)),
                ("updated_at",       models.DateTimeField(auto_now=True)),
            ],
        ),
        migrations.AddConstraint(
            model_name="userbalance",
            constraint=models.CheckConstraint(
                check=models.Q(balance_subunits__gte=0),
                name="balance_non_negative",
            ),
        ),

        # ── Transaction ───────────────────────────────────────────────────────
        migrations.CreateModel(
            name="Transaction",
            fields=[
                ("id",               models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("amount_subunits",  models.BigIntegerField()),
                ("currency",         models.CharField(default="INR", max_length=3)),
                ("transaction_type", models.CharField(choices=[("debit", "Debit"), ("credit", "Credit")], max_length=10)),
                ("status",           models.CharField(choices=[("pending", "Pending"), ("completed", "Completed"), ("failed", "Failed"), ("reversed", "Reversed")], default="pending", max_length=10)),
                ("sender_id",        models.UUIDField(db_index=True)),
                ("receiver_id",      models.UUIDField(db_index=True)),
                ("sequence_number",  models.BigIntegerField()),
                ("idempotency_key",  models.CharField(db_index=True, max_length=128, unique=True)),
                ("reversal_of",      models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="reversals", to="transactions.transaction")),
                ("metadata",         models.JSONField(blank=True, default=dict)),
                ("created_at",       models.DateTimeField(auto_now_add=True, db_index=True)),
            ],
        ),
        migrations.AddIndex(
            model_name="transaction",
            index=models.Index(fields=["sender_id", "-created_at"],   name="txn_sender_created_idx"),
        ),
        migrations.AddIndex(
            model_name="transaction",
            index=models.Index(fields=["receiver_id", "-created_at"], name="txn_receiver_created_idx"),
        ),
        migrations.AddIndex(
            model_name="transaction",
            index=models.Index(fields=["sender_id", "sequence_number"], name="txn_sender_seq_idx"),
        ),

        # ── IdempotencyKey ────────────────────────────────────────────────────
        migrations.CreateModel(
            name="IdempotencyKey",
            fields=[
                ("key",         models.CharField(max_length=128, primary_key=True, serialize=False)),
                ("user_id",     models.UUIDField(db_index=True)),
                ("response",    models.JSONField()),
                ("http_status", models.PositiveSmallIntegerField(default=200)),
                ("created_at",  models.DateTimeField(auto_now_add=True, db_index=True)),
            ],
        ),
        migrations.AddIndex(
            model_name="idempotencykey",
            index=models.Index(fields=["user_id", "created_at"], name="idem_user_created_idx"),
        ),

        # ── UserSummarySnapshot ───────────────────────────────────────────────
        migrations.CreateModel(
            name="UserSummarySnapshot",
            fields=[
                ("user_id",             models.UUIDField(primary_key=True, serialize=False)),
                ("total_debited",       models.BigIntegerField(default=0)),
                ("total_credited",      models.BigIntegerField(default=0)),
                ("transaction_count",   models.PositiveIntegerField(default=0)),
                ("last_transaction_at", models.DateTimeField(blank=True, null=True)),
                ("ranking_score",       models.BigIntegerField(db_index=True, default=0)),
                ("updated_at",          models.DateTimeField(auto_now=True)),
            ],
        ),
    ]
