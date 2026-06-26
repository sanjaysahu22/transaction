from django.urls import path
from django.views.generic import TemplateView
from transactions import views

urlpatterns = [
    # ── Frontend (serves index.html at /) ─────────────────────────────────────
    path('', TemplateView.as_view(template_name='index.html'), name='frontend'),

    # ── Health & diagnostics ──────────────────────────────────────────────────
    path('health',                       views.HealthView.as_view(),              name='health'),

    # ── Users ─────────────────────────────────────────────────────────────────
    path('users',                        views.UserListCreateView.as_view(),      name='users'),

    # ── Core assignment APIs ──────────────────────────────────────────────────
    path('transaction',                  views.TransactionCreateView.as_view(),   name='transaction-create'),
    path('summary/<uuid:user_id>',       views.SummaryView.as_view(),             name='summary'),
    path('ranking',                      views.RankingView.as_view(),             name='ranking'),

    # ── Supporting APIs ───────────────────────────────────────────────────────
    path('transactions/<uuid:user_id>',  views.TransactionHistoryView.as_view(),  name='tx-history'),

    # ── Demo / evaluator helper ───────────────────────────────────────────────
    path('seed',                         views.SeedView.as_view(),                name='seed'),
]