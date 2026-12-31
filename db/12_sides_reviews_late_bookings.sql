-- 12 — Guest reviews and same-day (late) bookings. Additive only: no existing
-- column, row or view is changed, so the previous version of the app keeps
-- working with it. Sides and optional desserts need no schema change.

-- One review per dinner, written by the guest who paid for it.
create table if not exists dinner_reviews (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null unique references orders(id) on delete cascade,
  guest_id      uuid references guests(id) on delete set null,
  service_date  date not null,
  rating        smallint not null check (rating between 1 and 5),
  comment       text check (char_length(comment) <= 1500),
  display_name  text check (char_length(display_name) <= 60),
  language      text not null default 'en',
  may_publish   boolean not null default false,   -- the guest agreed to it being shown publicly
  status        text not null default 'pending' check (status in ('pending', 'published', 'hidden')),
  moderated_by  text,
  moderated_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists dinner_reviews_status_idx on dinner_reviews (status, service_date desc);
alter table dinner_reviews enable row level security;
-- Service role only (no policies): guests write through a signed review link.

-- Late bookings: the Stripe payment page currently open for an order.
alter table orders add column if not exists stripe_checkout_session_id text;
-- Who in the back office added a late booking.
alter table orders add column if not exists added_by text;
-- Set once the "how was dinner?" email has been sent.
alter table orders add column if not exists review_requested_at timestamptz;

-- To undo:
--   drop table dinner_reviews;
--   alter table orders drop column stripe_checkout_session_id, drop column added_by, drop column review_requested_at;
