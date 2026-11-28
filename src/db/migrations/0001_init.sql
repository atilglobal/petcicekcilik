CREATE TABLE schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin', 'partner', 'staff', 'media', 'courier')),
  partner_slot smallint CHECK (partner_slot IN (1, 2)),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shop_name text NOT NULL DEFAULT 'PET Çiçekçilik',
  phone text NOT NULL DEFAULT '',
  whatsapp text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  instagram_url text NOT NULL DEFAULT '',
  open_minute integer NOT NULL DEFAULT 540,
  close_minute integer NOT NULL DEFAULT 1200,
  open_days integer NOT NULL DEFAULT 127,
  prep_minutes integer NOT NULL DEFAULT 60,
  courier_buffer_minutes integer NOT NULL DEFAULT 20,
  event_buffer_minutes integer NOT NULL DEFAULT 30,
  slot_minutes integer NOT NULL DEFAULT 120,
  reservation_minutes integer NOT NULL DEFAULT 20,
  max_days_normal integer NOT NULL DEFAULT 14,
  max_days_event integer NOT NULL DEFAULT 90,
  perishable_reserve_lead_days integer NOT NULL DEFAULT 1,
  paytr_fee_bps integer NOT NULL DEFAULT 0,
  media_commission_bps integer NOT NULL DEFAULT 500,
  own_couriers_enabled boolean NOT NULL DEFAULT false,
  meta_whatsapp_enabled boolean NOT NULL DEFAULT false,
  team_notify_phone text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO settings (id) VALUES (1);

CREATE TABLE closed_slots (
  id uuid PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL DEFAULT ''
);

CREATE TABLE districts (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE neighborhoods (
  id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts (id),
  name text NOT NULL,
  fee_kurus bigint NOT NULL,
  travel_minutes integer NOT NULL,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (district_id, name)
);

CREATE TABLE slides (
  id uuid PRIMARY KEY,
  image_path text NOT NULL,
  title text NOT NULL,
  button_text text NOT NULL,
  href text NOT NULL,
  sort integer NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false
);

CREATE TABLE collections (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE flower_types (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE products (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  line text NOT NULL CHECK (line IN ('live', 'artificial')),
  cargo_eligible boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE product_images (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  path text NOT NULL,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE product_collections (
  product_id uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  collection_id uuid NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, collection_id)
);

CREATE TABLE product_flower_types (
  product_id uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  flower_type_id uuid NOT NULL REFERENCES flower_types (id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, flower_type_id)
);

CREATE TABLE materials (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('stem', 'leaf', 'piece', 'meter')),
  perishable boolean NOT NULL DEFAULT true,
  reusable boolean NOT NULL DEFAULT true,
  component_role text NOT NULL CHECK (component_role IN ('primary', 'secondary', 'greenery', 'hardgood')),
  stock_qty numeric(20, 4) NOT NULL DEFAULT 0,
  reserved_qty numeric(20, 4) NOT NULL DEFAULT 0,
  stock_value_try numeric(20, 6) NOT NULL DEFAULT 0,
  suggested_sale_kurus bigint NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  CHECK (stock_qty >= 0),
  CHECK (reserved_qty >= 0),
  CHECK (reserved_qty <= stock_qty),
  CHECK (stock_value_try >= 0)
);

CREATE TABLE product_variants (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  name text NOT NULL,
  sku text NOT NULL UNIQUE,
  price_kurus bigint NOT NULL,
  labor_price_kurus bigint NOT NULL DEFAULT 0,
  size_label text NOT NULL DEFAULT '',
  color_label text NOT NULL DEFAULT '',
  stem_count integer,
  image_path text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE recipe_lines (
  id uuid PRIMARY KEY,
  variant_id uuid NOT NULL REFERENCES product_variants (id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES materials (id),
  qty numeric(20, 4) NOT NULL CHECK (qty > 0),
  component_role text NOT NULL CHECK (component_role IN ('primary', 'secondary', 'greenery', 'hardgood')),
  UNIQUE (variant_id, material_id)
);

CREATE TABLE campaigns (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  discount_bps integer,
  discount_kurus bigint,
  allow_coupon boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE coupons (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  discount_bps integer,
  discount_kurus bigint,
  min_subtotal_kurus bigint NOT NULL DEFAULT 0,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  active boolean NOT NULL DEFAULT true,
  max_uses integer,
  used_count integer NOT NULL DEFAULT 0
);

CREATE TABLE services (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  price_kurus bigint NOT NULL,
  local_ok boolean NOT NULL DEFAULT true,
  cargo_ok boolean NOT NULL DEFAULT false,
  kind text NOT NULL CHECK (kind IN ('photo', 'envelope', 'packaging', 'ribbon', 'other', 'set')),
  requires_upload boolean NOT NULL DEFAULT false,
  requires_text boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE service_products (
  service_id uuid NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, product_id)
);

CREATE TABLE service_set_items (
  set_id uuid NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES services (id),
  PRIMARY KEY (set_id, child_id)
);

CREATE TABLE gallery_items (
  id uuid PRIMARY KEY,
  category text NOT NULL,
  image_path text NOT NULL,
  caption text NOT NULL DEFAULT '',
  sort integer NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false
);

CREATE TABLE carts (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cart_items (
  id uuid PRIMARY KEY,
  cart_id uuid NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES product_variants (id),
  qty integer NOT NULL CHECK (qty > 0),
  UNIQUE (cart_id, variant_id)
);

CREATE TABLE cart_services (
  id uuid PRIMARY KEY,
  cart_id uuid NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services (id),
  qty integer NOT NULL CHECK (qty > 0),
  text_value text NOT NULL DEFAULT '',
  file_id uuid
);

CREATE TABLE stored_files (
  id uuid PRIMARY KEY,
  storage text NOT NULL CHECK (storage IN ('local', 'blob')),
  path text NOT NULL,
  mime text NOT NULL,
  size_bytes integer NOT NULL,
  order_id uuid,
  purpose text NOT NULL,
  owner_token_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id uuid PRIMARY KEY,
  public_no text NOT NULL UNIQUE,
  tracking_token text NOT NULL UNIQUE,
  channel text NOT NULL CHECK (channel IN ('shop', 'internet', 'instagram_dm')),
  source text NOT NULL CHECK (source IN ('direct', 'instagram')),
  status text NOT NULL,
  payment_status text NOT NULL,
  delivery_mode text NOT NULL CHECK (delivery_mode IN ('local', 'cargo')),
  recipient_mode text NOT NULL CHECK (recipient_mode IN ('self', 'gift', 'event')),
  hide_sender boolean NOT NULL DEFAULT false,
  sender_name text NOT NULL DEFAULT '',
  sender_phone text NOT NULL DEFAULT '',
  sender_email text NOT NULL DEFAULT '',
  recipient_name text NOT NULL DEFAULT '',
  recipient_phone text NOT NULL DEFAULT '',
  card_message text NOT NULL DEFAULT '',
  venue_name text NOT NULL DEFAULT '',
  venue_contact text NOT NULL DEFAULT '',
  venue_accept_at timestamptz,
  neighborhood_id uuid REFERENCES neighborhoods (id),
  address_line text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  delivery_date date,
  window_start timestamptz,
  window_end timestamptz,
  event_deadline timestamptz,
  subtotal_kurus bigint NOT NULL,
  discount_kurus bigint NOT NULL,
  service_kurus bigint NOT NULL DEFAULT 0,
  delivery_fee_kurus bigint NOT NULL DEFAULT 0,
  total_kurus bigint NOT NULL,
  suggested_kurus bigint,
  allow_substitution boolean NOT NULL DEFAULT false,
  whatsapp_opt_in boolean NOT NULL DEFAULT false,
  cargo_company text NOT NULL DEFAULT '',
  cargo_tracking text NOT NULL DEFAULT '',
  courier_cost_kurus bigint,
  materials_ready boolean NOT NULL DEFAULT false,
  materials_ready_at timestamptz,
  courier_called_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  review_required boolean NOT NULL DEFAULT false,
  review_reason text NOT NULL DEFAULT '',
  test_payment boolean NOT NULL DEFAULT false,
  instagram_code text NOT NULL DEFAULT '',
  coupon_code text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  cancelled_at timestamptz
);

CREATE TABLE order_items (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id uuid,
  variant_id uuid,
  name_snapshot text NOT NULL,
  variant_snapshot text NOT NULL,
  qty integer NOT NULL,
  unit_price_kurus bigint NOT NULL,
  discount_kurus bigint NOT NULL,
  line_total_kurus bigint NOT NULL,
  labor_price_kurus bigint NOT NULL DEFAULT 0
);

CREATE TABLE order_components (
  id uuid PRIMARY KEY,
  order_item_id uuid REFERENCES order_items (id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES materials (id),
  name_snapshot text NOT NULL,
  unit text NOT NULL,
  component_role text NOT NULL,
  reusable boolean NOT NULL,
  perishable boolean NOT NULL,
  recipe_qty numeric(20, 4) NOT NULL,
  actual_qty numeric(20, 4),
  returned_qty numeric(20, 4) NOT NULL DEFAULT 0,
  unit_cost_try numeric(20, 6),
  consumed boolean NOT NULL DEFAULT false
);

CREATE TABLE order_services (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  service_id uuid,
  name_snapshot text NOT NULL,
  price_kurus bigint NOT NULL,
  qty integer NOT NULL DEFAULT 1,
  text_value text NOT NULL DEFAULT '',
  file_id uuid,
  printed boolean NOT NULL DEFAULT false,
  enveloped boolean NOT NULL DEFAULT false
);

CREATE TABLE order_adjustments (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  amount_kurus bigint NOT NULL,
  note text NOT NULL,
  method text NOT NULL CHECK (method IN ('cash', 'pos', 'bank')),
  actor_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  merchant_oid text NOT NULL UNIQUE,
  amount_kurus bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
  test_mode boolean NOT NULL DEFAULT false,
  paytr_fee_kurus bigint NOT NULL DEFAULT 0,
  provider_total_kurus bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  failed_reason text NOT NULL DEFAULT ''
);

CREATE TABLE payment_events (
  id uuid PRIMARY KEY,
  merchant_oid text NOT NULL,
  event_key text NOT NULL UNIQUE,
  status text NOT NULL,
  total_amount text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refunds (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments (id),
  order_id uuid NOT NULL REFERENCES orders (id),
  amount_kurus bigint NOT NULL CHECK (amount_kurus > 0),
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'success', 'failed', 'unknown')),
  reference_no text NOT NULL UNIQUE,
  actor_id uuid NOT NULL REFERENCES users (id),
  provider_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE TABLE reservations (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  material_id uuid NOT NULL REFERENCES materials (id),
  component_id uuid,
  qty numeric(20, 4) NOT NULL CHECK (qty > 0),
  status text NOT NULL CHECK (status IN ('held', 'committed', 'released', 'consumed')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stock_movements (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  material_id uuid NOT NULL REFERENCES materials (id),
  kind text NOT NULL CHECK (kind IN ('purchase', 'waste', 'consume', 'return', 'correction')),
  qty numeric(20, 4) NOT NULL,
  unit_cost_try numeric(20, 6) NOT NULL,
  value_try numeric(20, 6) NOT NULL,
  reason text NOT NULL,
  ref_type text,
  ref_id uuid,
  idempotency_key text UNIQUE
);

CREATE TABLE procurement_needs (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  material_id uuid NOT NULL REFERENCES materials (id),
  qty numeric(20, 4) NOT NULL,
  needed_on date NOT NULL,
  status text NOT NULL DEFAULT 'open'
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY,
  dedupe_key text NOT NULL UNIQUE,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  template text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'skipped_disabled', 'skipped_no_provider')),
  order_id uuid,
  recipient text NOT NULL,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE call_tasks (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz
);

CREATE TABLE reviews (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES orders (id),
  product_stars smallint NOT NULL CHECK (product_stars BETWEEN 1 AND 5),
  delivery_stars smallint NOT NULL CHECK (delivery_stars BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE courier_assignments (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES orders (id),
  courier_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE instagram_links (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  label text NOT NULL,
  media_user_id uuid REFERENCES users (id),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE commissions (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  media_user_id uuid REFERENCES users (id),
  kind text NOT NULL CHECK (kind IN ('estimate', 'final', 'adjustment')),
  amount_kurus bigint NOT NULL,
  base_kurus bigint NOT NULL,
  rate_bps integer NOT NULL,
  superseded boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commission_payments (
  id uuid PRIMARY KEY,
  paid_on date NOT NULL,
  total_kurus bigint NOT NULL,
  source text NOT NULL CHECK (source IN ('cash', 'bank')),
  actor_id uuid NOT NULL REFERENCES users (id),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commission_allocations (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES commission_payments (id),
  commission_id uuid NOT NULL UNIQUE REFERENCES commissions (id),
  amount_kurus bigint NOT NULL
);

CREATE TABLE financial_events (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  kind text NOT NULL,
  amount_kurus bigint NOT NULL DEFAULT 0,
  cash_delta bigint NOT NULL DEFAULT 0,
  bank_delta bigint NOT NULL DEFAULT 0,
  paytr_delta bigint NOT NULL DEFAULT 0,
  payable_delta bigint NOT NULL DEFAULT 0,
  budget_daily_delta bigint NOT NULL DEFAULT 0,
  budget_reserve_delta bigint NOT NULL DEFAULT 0,
  p1_earned_delta bigint NOT NULL DEFAULT 0,
  p1_offset_delta bigint NOT NULL DEFAULT 0,
  p1_paid_delta bigint NOT NULL DEFAULT 0,
  p1_advance_delta bigint NOT NULL DEFAULT 0,
  p2_earned_delta bigint NOT NULL DEFAULT 0,
  p2_offset_delta bigint NOT NULL DEFAULT 0,
  p2_paid_delta bigint NOT NULL DEFAULT 0,
  p2_advance_delta bigint NOT NULL DEFAULT 0,
  reason text NOT NULL,
  ref_type text,
  ref_id uuid,
  corrects_event_id uuid,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE expenses (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('supplier_payment', 'rent', 'salary', 'general', 'courier', 'paytr_fee', 'waste')),
  amount_kurus bigint NOT NULL,
  occurred_on date NOT NULL,
  note text NOT NULL DEFAULT '',
  order_id uuid,
  financial_event_id uuid,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE month_closes (
  id uuid PRIMARY KEY,
  year integer NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  revenue_kurus bigint NOT NULL,
  refund_kurus bigint NOT NULL,
  cogs_kurus bigint NOT NULL,
  courier_kurus bigint NOT NULL,
  paytr_fee_kurus bigint NOT NULL,
  commission_kurus bigint NOT NULL,
  operating_kurus bigint NOT NULL,
  waste_kurus bigint NOT NULL,
  loss_applied_kurus bigint NOT NULL,
  distributable_kurus bigint NOT NULL,
  new_loss_carry_kurus bigint NOT NULL,
  share_daily_kurus bigint NOT NULL,
  share_reserve_kurus bigint NOT NULL,
  share_p1_kurus bigint NOT NULL,
  share_p2_kurus bigint NOT NULL,
  advance_offset_p1_kurus bigint NOT NULL,
  advance_offset_p2_kurus bigint NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid NOT NULL REFERENCES users (id),
  UNIQUE (year, month)
);

CREATE INDEX orders_delivery_date_idx ON orders (delivery_date);
CREATE INDEX reservations_order_idx ON reservations (order_id, status);
CREATE INDEX notifications_status_idx ON notifications (status);
CREATE INDEX financial_events_at_idx ON financial_events (at);
CREATE INDEX stock_movements_material_idx ON stock_movements (material_id, at);

CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'kesinlesmis kayit degistirilemez';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER financial_events_immutable
  BEFORE UPDATE OR DELETE ON financial_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TRIGGER stock_movements_immutable
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TRIGGER month_closes_immutable
  BEFORE UPDATE OR DELETE ON month_closes
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TRIGGER payment_events_immutable
  BEFORE UPDATE OR DELETE ON payment_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
