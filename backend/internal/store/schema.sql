-- Schema for the Go ledger service.
-- Table and column names intentionally match the Django models so the Go
-- service can run against an existing Neon/Django database without a data
-- migration. Every statement is idempotent.

CREATE TABLE IF NOT EXISTS transactions_user (
    id         uuid PRIMARY KEY,
    name       varchar(128) NOT NULL,
    email      varchar(254) NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions_userbalance (
    user_id          uuid PRIMARY KEY,
    balance_subunits bigint NOT NULL DEFAULT 0,
    version          bigint NOT NULL DEFAULT 0,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT balance_non_negative CHECK (balance_subunits >= 0)
);

CREATE TABLE IF NOT EXISTS transactions_transaction (
    id              uuid PRIMARY KEY,
    amount_subunits bigint NOT NULL,
    currency        varchar(3) NOT NULL DEFAULT 'INR',
    transaction_type varchar(10) NOT NULL,
    status          varchar(10) NOT NULL DEFAULT 'pending',
    sender_id       uuid NOT NULL,
    receiver_id     uuid NOT NULL,
    sequence_number bigint NOT NULL,
    idempotency_key varchar(128) NOT NULL UNIQUE,
    reversal_of_id  uuid NULL REFERENCES transactions_transaction (id),
    metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS txn_sender_created_idx ON transactions_transaction (sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS txn_receiver_created_idx ON transactions_transaction (receiver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS txn_sender_seq_idx ON transactions_transaction (sender_id, sequence_number);

CREATE TABLE IF NOT EXISTS transactions_idempotencykey (
    key         varchar(128) PRIMARY KEY,
    user_id     uuid NOT NULL,
    response    jsonb NOT NULL,
    http_status smallint NOT NULL DEFAULT 200,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idem_user_created_idx ON transactions_idempotencykey (user_id, created_at);

CREATE TABLE IF NOT EXISTS transactions_usersummarysnapshot (
    user_id             uuid PRIMARY KEY,
    total_debited       bigint NOT NULL DEFAULT 0,
    total_credited      bigint NOT NULL DEFAULT 0,
    transaction_count   integer NOT NULL DEFAULT 0,
    last_transaction_at timestamptz NULL,
    ranking_score       bigint NOT NULL DEFAULT 0,
    updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS summary_ranking_idx ON transactions_usersummarysnapshot (ranking_score DESC, user_id ASC);
