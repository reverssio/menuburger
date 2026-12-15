alter table public.customers
  add column if not exists ui_prefs_updated_at timestamptz;

grant update (ui_prefs_updated_at) on public.customers to authenticated;

create or replace function public.customer_session_get(
  p_server_secret text,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sess private.customer_sessions%rowtype;
  v_cust public.customers%rowtype;
  v_email_confirmed boolean := false;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_sess
  from private.customer_sessions
  where token_hash = p_token_hash
    and revoked_at is null
    and expires_at > now()
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  select * into v_cust from public.customers where id = v_sess.customer_id;
  if not found or not v_cust.is_active or (v_cust.locked_until is not null and v_cust.locked_until > now())
     or exists (select 1 from public.staff_users where id = v_cust.id) then
    update private.customer_sessions set revoked_at = now() where id = v_sess.id;
    return jsonb_build_object('ok', false, 'reason', 'inactive');
  end if;

  select (email_confirmed_at is not null) into v_email_confirmed from auth.users where id = v_cust.id;

  return jsonb_build_object(
    'ok', true,
    'session', jsonb_build_object(
      'id', v_sess.id,
      'csrfToken', v_sess.csrf_token,
      'accessToken', v_sess.access_token,
      'refreshToken', v_sess.refresh_token,
      'accessExpiresAt', v_sess.access_expires_at,
      'expiresAt', v_sess.expires_at
    ),
    'customer', jsonb_build_object(
      'id', v_cust.id,
      'fullName', v_cust.full_name,
      'email', v_cust.email,
      'contactNumber', v_cust.contact_number,
      'defaultDeliveryAddress', v_cust.default_delivery_address,
      'defaultDeliveryLandmark', v_cust.default_delivery_landmark,
      'preferredBranchId', v_cust.preferred_branch_id,
      'preferredServiceMode', v_cust.preferred_service_mode,
      'reducedMotionPref', v_cust.reduced_motion_pref,
      'themePref', v_cust.theme_pref,
      'uiPrefsUpdatedAt', v_cust.ui_prefs_updated_at,
      'emailVerified', coalesce(v_email_confirmed, false),
      'createdAt', v_cust.created_at
    )
  );
end;
$$;

revoke all on function public.customer_session_get(text, text) from public;
grant execute on function public.customer_session_get(text, text) to anon, authenticated;

create table if not exists public.order_feedback (
  id bigint generated always as identity primary key,
  order_id bigint not null unique references public.orders(id) on delete restrict,
  overall_rating smallint not null check (overall_rating between 1 and 5),
  food_quality_rating smallint check (food_quality_rating is null or food_quality_rating between 1 and 5),
  speed_rating smallint check (speed_rating is null or speed_rating between 1 and 5),
  service_rating smallint check (service_rating is null or service_rating between 1 and 5),
  would_order_again boolean,
  comment text check (comment is null or char_length(comment) <= 500),
  follow_up_note text check (follow_up_note is null or char_length(follow_up_note) <= 500),
  allow_public_display boolean not null default false,
  triage_status text not null default 'new' check (triage_status in ('new', 'acknowledged', 'resolved')),
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edit_locked_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists idx_order_feedback_submitted_at on public.order_feedback (submitted_at desc);
create index if not exists idx_order_feedback_triage_status on public.order_feedback (triage_status);
create index if not exists idx_order_feedback_overall_rating on public.order_feedback (overall_rating);

create table if not exists public.order_feedback_items (
  id bigint generated always as identity primary key,
  feedback_id bigint not null references public.order_feedback(id) on delete cascade,
  order_item_id bigint not null references public.order_items(id) on delete restrict,
  sentiment text not null check (sentiment in ('like', 'dislike')),
  is_active boolean not null default true,
  unique (feedback_id, order_item_id)
);

create index if not exists idx_order_feedback_items_order_item on public.order_feedback_items (order_item_id);

create table if not exists public.order_feedback_responses (
  id bigint generated always as identity primary key,
  feedback_id bigint not null references public.order_feedback(id) on delete cascade,
  actor_staff_id uuid not null references public.staff_users(id) on delete restrict,
  response_type text not null check (response_type in ('status_change', 'public_reply')),
  from_status text check (from_status is null or from_status in ('new', 'acknowledged', 'resolved')),
  to_status text check (to_status is null or to_status in ('new', 'acknowledged', 'resolved')),
  reply_text text check (reply_text is null or char_length(reply_text) <= 500),
  created_at timestamptz not null default now()
);

create unique index if not exists uq_order_feedback_one_public_reply
  on public.order_feedback_responses (feedback_id)
  where response_type = 'public_reply';

create index if not exists idx_order_feedback_responses_feedback on public.order_feedback_responses (feedback_id);
create index if not exists idx_order_feedback_responses_actor on public.order_feedback_responses (actor_staff_id);

create or replace function private.fn_guard_order_feedback()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.order_id is distinct from old.order_id
       or new.submitted_at is distinct from old.submitted_at
       or new.edit_locked_at is distinct from old.edit_locked_at then
      raise exception 'Immutable feedback columns cannot be modified.' using errcode = '42501';
    end if;
    new.updated_at := now();
  end if;

  select * into v_order from public.orders where id = new.order_id;
  if not found then
    raise exception 'Referenced order does not exist.' using errcode = '23503';
  end if;

  if v_order.status <> 'completed' then
    raise exception 'Feedback requires a completed order.' using errcode = '23514';
  end if;

  if v_order.customer_id is null then
    raise exception 'Feedback requires an authenticated customer order.' using errcode = '23514';
  end if;

  if new.comment is not null then
    new.comment := nullif(regexp_replace(btrim(regexp_replace(new.comment, '<[^>]*>', '', 'g')), '\s+', ' ', 'g'), '');
    if new.comment is not null and char_length(new.comment) > 500 then
      raise exception 'Comment must be 500 characters or fewer.' using errcode = '22001';
    end if;
  end if;

  if new.follow_up_note is not null then
    new.follow_up_note := nullif(regexp_replace(btrim(regexp_replace(new.follow_up_note, '<[^>]*>', '', 'g')), '\s+', ' ', 'g'), '');
    if new.follow_up_note is not null and char_length(new.follow_up_note) > 500 then
      raise exception 'Follow-up note must be 500 characters or fewer.' using errcode = '22001';
    end if;
  end if;

  return new;
end;
$$;

create or replace trigger trg_order_feedback_guard
  before insert or update on public.order_feedback
  for each row execute function private.fn_guard_order_feedback();

create or replace function private.fn_guard_order_feedback_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fb_order_id bigint;
  v_item_order_id bigint;
begin
  select order_id into v_fb_order_id from public.order_feedback where id = new.feedback_id;
  select order_id into v_item_order_id from public.order_items where id = new.order_item_id;

  if v_fb_order_id is null or v_item_order_id is null or v_fb_order_id <> v_item_order_id then
    raise exception 'Feedback item must belong to the same order.' using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace trigger trg_order_feedback_items_guard
  before insert or update on public.order_feedback_items
  for each row execute function private.fn_guard_order_feedback_item();

alter table public.order_feedback enable row level security;
alter table public.order_feedback_items enable row level security;
alter table public.order_feedback_responses enable row level security;

revoke all on public.order_feedback, public.order_feedback_items, public.order_feedback_responses from public, anon, authenticated;
grant select on public.order_feedback, public.order_feedback_items, public.order_feedback_responses to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'order_feedback'
      and policyname = 'order_feedback_select'
  ) then
    create policy order_feedback_select on public.order_feedback
      for select to authenticated
      using (
        exists (
          select 1
          from public.orders o
          where o.id = order_id
            and (
              (o.customer_id = (select auth.uid()) and (select private.is_active_customer()))
              or (select private.current_staff_role()) = 'administrator'
              or (
                (select private.current_staff_role()) = 'branch_manager'
                and o.branch_id = (select private.current_staff_branch_id())
              )
            )
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'order_feedback_items'
      and policyname = 'order_feedback_items_select'
  ) then
    create policy order_feedback_items_select on public.order_feedback_items
      for select to authenticated
      using (
        is_active = true
        and exists (
          select 1
          from public.order_feedback f
          join public.orders o on o.id = f.order_id
          where f.id = feedback_id
            and (
              (o.customer_id = (select auth.uid()) and (select private.is_active_customer()))
              or (select private.current_staff_role()) = 'administrator'
              or (
                (select private.current_staff_role()) = 'branch_manager'
                and o.branch_id = (select private.current_staff_branch_id())
              )
            )
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'order_feedback_responses'
      and policyname = 'order_feedback_responses_select'
  ) then
    create policy order_feedback_responses_select on public.order_feedback_responses
      for select to authenticated
      using (
        exists (
          select 1
          from public.order_feedback f
          join public.orders o on o.id = f.order_id
          where f.id = feedback_id
            and (
              (
                response_type = 'public_reply'
                and o.customer_id = (select auth.uid())
                and (select private.is_active_customer())
              )
              or (select private.current_staff_role()) = 'administrator'
              or (
                (select private.current_staff_role()) = 'branch_manager'
                and o.branch_id = (select private.current_staff_branch_id())
              )
            )
        )
      );
  end if;
end $$;

create or replace function private.build_feedback_json(
  p_fb public.order_feedback,
  p_order_number text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item_sentiments jsonb;
  v_public_reply jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'orderItemId', fi.order_item_id,
    'menuItemId', oi.menu_item_id,
    'productName', oi.product_name,
    'sentiment', fi.sentiment
  ) order by fi.id asc), '[]'::jsonb)
  into v_item_sentiments
  from public.order_feedback_items fi
  join public.order_items oi on oi.id = fi.order_item_id
  where fi.feedback_id = p_fb.id
    and fi.is_active = true;

  select jsonb_build_object(
    'id', r.id,
    'replyText', r.reply_text,
    'createdAt', r.created_at,
    'actorName', su.full_name
  )
  into v_public_reply
  from public.order_feedback_responses r
  join public.staff_users su on su.id = r.actor_staff_id
  where r.feedback_id = p_fb.id
    and r.response_type = 'public_reply'
  limit 1;

  return jsonb_build_object(
    'id', p_fb.id,
    'orderNumber', p_order_number,
    'overallRating', p_fb.overall_rating,
    'foodQualityRating', p_fb.food_quality_rating,
    'speedRating', p_fb.speed_rating,
    'serviceRating', p_fb.service_rating,
    'wouldOrderAgain', p_fb.would_order_again,
    'comment', p_fb.comment,
    'followUpNote', p_fb.follow_up_note,
    'allowPublicDisplay', p_fb.allow_public_display,
    'triageStatus', p_fb.triage_status,
    'submittedAt', p_fb.submitted_at,
    'updatedAt', p_fb.updated_at,
    'editLockedAt', p_fb.edit_locked_at,
    'canEdit', (now() <= p_fb.edit_locked_at),
    'itemSentiments', v_item_sentiments,
    'publicReply', v_public_reply
  );
end;
$$;

create or replace function public.customer_submit_or_edit_feedback(
  p_order_number text,
  p_overall_rating smallint,
  p_food_quality_rating smallint default null,
  p_speed_rating smallint default null,
  p_service_rating smallint default null,
  p_would_order_again boolean default null,
  p_comment text default null,
  p_follow_up_note text default null,
  p_allow_public_display boolean default false,
  p_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_order public.orders%rowtype;
  v_existing public.order_feedback%rowtype;
  v_fb public.order_feedback%rowtype;
  v_is_edit boolean := false;
  v_comment text;
  v_follow_up text;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_entry jsonb;
  v_raw_item_id text;
  v_item_id bigint;
  v_sentiment text;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Sign in to your customer account to continue.');
  end if;

  if p_overall_rating is null or p_overall_rating < 1 or p_overall_rating > 5 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Choose an overall rating from 1 to 5.');
  end if;

  if p_food_quality_rating is not null and (p_food_quality_rating < 1 or p_food_quality_rating > 5) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Food quality rating must be from 1 to 5.');
  end if;

  if p_speed_rating is not null and (p_speed_rating < 1 or p_speed_rating > 5) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Speed rating must be from 1 to 5.');
  end if;

  if p_service_rating is not null and (p_service_rating < 1 or p_service_rating > 5) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Service rating must be from 1 to 5.');
  end if;

  v_comment := nullif(regexp_replace(btrim(regexp_replace(coalesce(p_comment, ''), '<[^>]*>', '', 'g')), '\s+', ' ', 'g'), '');
  if v_comment is not null and char_length(v_comment) > 500 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Comment must be 500 characters or fewer.');
  end if;

  v_follow_up := nullif(regexp_replace(btrim(regexp_replace(coalesce(p_follow_up_note, ''), '<[^>]*>', '', 'g')), '\s+', ' ', 'g'), '');
  if v_follow_up is not null and char_length(v_follow_up) > 500 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Follow-up note must be 500 characters or fewer.');
  end if;

  if jsonb_typeof(v_items) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Item ratings must be a list.');
  end if;

  if jsonb_array_length(v_items) > 50 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Too many item ratings were provided.');
  end if;

  select * into v_order
  from public.orders
  where customer_id = v_uid
    and upper(order_number) = upper(btrim(coalesce(p_order_number, '')))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  if v_order.status <> 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'order-not-completed', 'message', 'You can rate an order after it is completed.');
  end if;

  for v_entry in select * from jsonb_array_elements(v_items)
  loop
    if jsonb_typeof(v_entry) <> 'object' then
      return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Each item rating must be an object.');
    end if;
    v_raw_item_id := coalesce(v_entry->>'orderItemId', v_entry->>'order_item_id', '');
    v_sentiment := lower(btrim(coalesce(v_entry->>'sentiment', '')));
    if v_raw_item_id !~ '^\d+$' or v_sentiment not in ('like', 'dislike') then
      return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Each item rating needs a valid order item and like or dislike.');
    end if;
    v_item_id := v_raw_item_id::bigint;
    if not exists (
      select 1 from public.order_items oi
      where oi.id = v_item_id and oi.order_id = v_order.id
    ) then
      return jsonb_build_object('ok', false, 'reason', 'invalid-item', 'message', 'One or more rated items do not belong to this order.');
    end if;
  end loop;

  select * into v_existing
  from public.order_feedback
  where order_id = v_order.id
  for update;

  if not found then
    v_is_edit := false;
    insert into public.order_feedback (
      order_id,
      overall_rating,
      food_quality_rating,
      speed_rating,
      service_rating,
      would_order_again,
      comment,
      follow_up_note,
      allow_public_display
    ) values (
      v_order.id,
      p_overall_rating,
      p_food_quality_rating,
      p_speed_rating,
      p_service_rating,
      p_would_order_again,
      v_comment,
      v_follow_up,
      coalesce(p_allow_public_display, false)
    )
    returning * into v_fb;
  else
    if now() > v_existing.edit_locked_at then
      return jsonb_build_object('ok', false, 'reason', 'edit-window-closed', 'message', 'The 24-hour edit window for this feedback has closed.');
    end if;
    v_is_edit := true;
    update public.order_feedback
    set overall_rating = p_overall_rating,
        food_quality_rating = p_food_quality_rating,
        speed_rating = p_speed_rating,
        service_rating = p_service_rating,
        would_order_again = p_would_order_again,
        comment = v_comment,
        follow_up_note = v_follow_up,
        allow_public_display = coalesce(p_allow_public_display, false)
    where id = v_existing.id
    returning * into v_fb;

    update public.order_feedback_items
    set is_active = false
    where feedback_id = v_fb.id;
  end if;

  for v_entry in select * from jsonb_array_elements(v_items)
  loop
    v_item_id := coalesce(v_entry->>'orderItemId', v_entry->>'order_item_id')::bigint;
    v_sentiment := lower(btrim(v_entry->>'sentiment'));
    insert into public.order_feedback_items (feedback_id, order_item_id, sentiment, is_active)
    values (v_fb.id, v_item_id, v_sentiment, true)
    on conflict (feedback_id, order_item_id) do update
      set sentiment = excluded.sentiment,
          is_active = true;
  end loop;

  insert into public.audit_logs (
    actor_customer_id,
    actor_role,
    branch_id,
    event_type,
    entity_type,
    entity_id,
    details
  ) values (
    v_uid,
    'customer',
    v_order.branch_id,
    case when v_is_edit then 'feedback_updated' else 'feedback_submitted' end,
    'order_feedback',
    v_order.order_number,
    jsonb_build_object('feedbackId', v_fb.id, 'overallRating', v_fb.overall_rating)
  );

  return jsonb_build_object(
    'ok', true,
    'isEdit', v_is_edit,
    'feedback', private.build_feedback_json(v_fb, v_order.order_number)
  );
end;
$$;

create or replace function public.customer_get_order_feedback(
  p_order_number text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_order public.orders%rowtype;
  v_fb public.order_feedback%rowtype;
  v_has_fb boolean := false;
  v_completed_at timestamptz;
  v_items jsonb;
  v_can_rate boolean := false;
  v_can_edit boolean := false;
  v_reason text := null;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Sign in to your customer account to continue.');
  end if;

  select * into v_order
  from public.orders
  where customer_id = v_uid
    and upper(order_number) = upper(btrim(coalesce(p_order_number, '')))
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  select max(h.created_at)
  into v_completed_at
  from public.order_status_history h
  where h.order_id = v_order.id
    and h.status = 'completed';

  if v_completed_at is null and v_order.status = 'completed' then
    v_completed_at := v_order.updated_at;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'orderItemId', oi.id,
    'menuItemId', oi.menu_item_id,
    'productName', oi.product_name,
    'quantity', oi.quantity
  ) order by oi.id asc), '[]'::jsonb)
  into v_items
  from public.order_items oi
  where oi.order_id = v_order.id;

  select * into v_fb from public.order_feedback where order_id = v_order.id limit 1;
  v_has_fb := found;

  if v_order.status <> 'completed' then
    v_can_rate := false;
    v_can_edit := false;
    v_reason := 'order-not-completed';
  elsif not v_has_fb then
    v_can_rate := true;
    v_can_edit := false;
    v_reason := null;
  elsif now() <= v_fb.edit_locked_at then
    v_can_rate := false;
    v_can_edit := true;
    v_reason := null;
  else
    v_can_rate := false;
    v_can_edit := false;
    v_reason := 'edit-window-closed';
  end if;

  return jsonb_build_object(
    'ok', true,
    'orderNumber', v_order.order_number,
    'orderStatus', v_order.status,
    'orderType', v_order.order_type,
    'branchId', v_order.branch_id,
    'completedAt', v_completed_at,
    'canRate', v_can_rate,
    'canEdit', v_can_edit,
    'reason', v_reason,
    'items', v_items,
    'feedback', case when v_has_fb then private.build_feedback_json(v_fb, v_order.order_number) else null end
  );
end;
$$;

create or replace function public.customer_list_feedback_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_orders jsonb := '[]'::jsonb;
  v_unrated_recent integer := 0;
  v_latest_unrated jsonb := null;
  v_unread_replies integer := 0;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Sign in to your customer account to continue.');
  end if;

  with base as (
    select
      o.id,
      o.order_number,
      o.branch_id,
      o.order_type,
      coalesce(
        (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.status = 'completed'),
        o.updated_at
      ) as completed_at,
      f.id as feedback_id,
      f.overall_rating,
      f.edit_locked_at,
      r.id as reply_id,
      r.created_at as reply_at,
      r.reply_text
    from public.orders o
    left join public.order_feedback f on f.order_id = o.id
    left join public.order_feedback_responses r
      on r.feedback_id = f.id and r.response_type = 'public_reply'
    where o.customer_id = v_uid
      and o.status = 'completed'
    order by completed_at desc, o.id desc
    limit 100
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'orderNumber', b.order_number,
      'branchId', b.branch_id,
      'orderType', b.order_type,
      'completedAt', b.completed_at,
      'hasFeedback', (b.feedback_id is not null),
      'overallRating', b.overall_rating,
      'canEdit', (b.feedback_id is not null and now() <= b.edit_locked_at),
      'editLockedAt', b.edit_locked_at,
      'hasPublicReply', (b.reply_id is not null),
      'publicReplyAt', b.reply_at,
      'publicReplyText', b.reply_text
    ) order by b.completed_at desc, b.id desc), '[]'::jsonb),
    count(*) filter (where b.feedback_id is null and b.completed_at >= now() - interval '14 days')::integer,
    count(*) filter (where b.reply_id is not null)::integer
  into v_orders, v_unrated_recent, v_unread_replies
  from base b;

  select jsonb_build_object(
    'orderNumber', o.order_number,
    'branchId', o.branch_id,
    'orderType', o.order_type,
    'completedAt', coalesce(
      (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.status = 'completed'),
      o.updated_at
    )
  )
  into v_latest_unrated
  from public.orders o
  left join public.order_feedback f on f.order_id = o.id
  where o.customer_id = v_uid
    and o.status = 'completed'
    and f.id is null
    and coalesce(
      (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.status = 'completed'),
      o.updated_at
    ) >= now() - interval '14 days'
  order by coalesce(
    (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.status = 'completed'),
    o.updated_at
  ) desc, o.id desc
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'orders', v_orders,
    'unratedRecentCount', coalesce(v_unrated_recent, 0),
    'latestUnratedOrder', v_latest_unrated,
    'unreadReplyCount', coalesce(v_unread_replies, 0)
  );
end;
$$;

create or replace function public.staff_get_feedback_dashboard(
  p_branch_id text default null,
  p_rating smallint default null,
  p_order_type text default null,
  p_triage_status text default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.staff_users%rowtype;
  v_req_branch text := nullif(btrim(coalesce(p_branch_id, '')), '');
  v_branch_scope text := null;
  v_order_type text := nullif(lower(btrim(coalesce(p_order_type, ''))), '');
  v_triage_status text := nullif(lower(btrim(coalesce(p_triage_status, ''))), '');
  v_limit integer := greatest(1, least(100, coalesce(p_limit, 50)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_total_rated integer := 0;
  v_awaiting_count integer := 0;
  v_rated_14d_count integer := 0;
  v_summary jsonb;
  v_branch_comparison jsonb;
  v_item_sentiment jsonb;
  v_needs_attention jsonb;
  v_items jsonb;
  v_total_filtered integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Staff sign-in is required.');
  end if;

  select * into v_staff
  from public.staff_users
  where id = v_uid
    and is_active = true
    and (locked_until is null or locked_until <= now())
  limit 1;

  if not found or v_staff.role_code not in ('administrator', 'branch_manager', 'kitchen_staff', 'cashier', 'accountant') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Your role cannot view customer feedback.');
  end if;

  if v_staff.role_code in ('branch_manager', 'kitchen_staff', 'cashier') then
    if v_req_branch is not null and v_req_branch <> v_staff.branch_id then
      return jsonb_build_object('ok', false, 'reason', 'branch-forbidden', 'message', 'You can only view feedback for your assigned branch.');
    end if;
    v_branch_scope := v_staff.branch_id;
  else
    v_branch_scope := v_req_branch;
  end if;

  if v_staff.role_code = 'kitchen_staff' then
    select count(*)::integer
    into v_total_rated
    from public.order_feedback f
    join public.orders o on o.id = f.order_id
    where o.branch_id = v_branch_scope
      and (p_date_from is null or f.submitted_at >= p_date_from)
      and (p_date_to is null or f.submitted_at <= p_date_to);

    select coalesce(jsonb_agg(jsonb_build_object(
      'productName', s.product_name,
      'likes', s.likes,
      'dislikes', s.dislikes,
      'totalMentions', s.total_mentions
    ) order by s.total_mentions desc, s.likes desc, s.product_name asc), '[]'::jsonb)
    into v_item_sentiment
    from (
      select
        oi.product_name,
        count(*) filter (where fi.sentiment = 'like')::integer as likes,
        count(*) filter (where fi.sentiment = 'dislike')::integer as dislikes,
        count(*)::integer as total_mentions
      from public.order_feedback_items fi
      join public.order_feedback f on f.id = fi.feedback_id
      join public.orders o on o.id = f.order_id
      join public.order_items oi on oi.id = fi.order_item_id
      where o.branch_id = v_branch_scope
        and fi.is_active = true
        and (p_date_from is null or f.submitted_at >= p_date_from)
        and (p_date_to is null or f.submitted_at <= p_date_to)
      group by oi.product_name
    ) s;

    return jsonb_build_object(
      'ok', true,
      'role', v_staff.role_code,
      'branchId', v_branch_scope,
      'totalRatedOrders', coalesce(v_total_rated, 0),
      'itemSentiment', v_item_sentiment
    );
  end if;

  if v_staff.role_code = 'cashier' then
    select count(*)::integer
    into v_awaiting_count
    from public.orders o
    where o.branch_id = v_branch_scope
      and o.status = 'completed'
      and o.customer_id is not null
      and not exists (select 1 from public.order_feedback f where f.order_id = o.id)
      and coalesce(
        (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.status = 'completed'),
        o.updated_at
      ) >= now() - interval '14 days';

    select count(*)::integer
    into v_rated_14d_count
    from public.order_feedback f
    join public.orders o on o.id = f.order_id
    where o.branch_id = v_branch_scope
      and f.submitted_at >= now() - interval '14 days';

    return jsonb_build_object(
      'ok', true,
      'role', v_staff.role_code,
      'branchId', v_branch_scope,
      'awaitingFeedbackCount', coalesce(v_awaiting_count, 0),
      'ratedLast14DaysCount', coalesce(v_rated_14d_count, 0)
    );
  end if;

  select jsonb_build_object(
    'avgRating', case when count(*) > 0 then round(avg(f.overall_rating)::numeric, 2) else null end,
    'totalCount', count(*)::integer,
    'distribution', jsonb_build_object(
      '1', count(*) filter (where f.overall_rating = 1)::integer,
      '2', count(*) filter (where f.overall_rating = 2)::integer,
      '3', count(*) filter (where f.overall_rating = 3)::integer,
      '4', count(*) filter (where f.overall_rating = 4)::integer,
      '5', count(*) filter (where f.overall_rating = 5)::integer
    ),
    'aspectAvgs', jsonb_build_object(
      'foodQuality', case when count(f.food_quality_rating) > 0 then round(avg(f.food_quality_rating)::numeric, 2) else null end,
      'speed', case when count(f.speed_rating) > 0 then round(avg(f.speed_rating)::numeric, 2) else null end,
      'service', case when count(f.service_rating) > 0 then round(avg(f.service_rating)::numeric, 2) else null end
    ),
    'wouldOrderAgainPct', case
      when count(f.would_order_again) > 0 then round((count(*) filter (where f.would_order_again = true)::numeric * 100.0) / count(f.would_order_again)::numeric, 1)
      else null
    end,
    'needsAttentionCount', count(*) filter (where f.overall_rating <= 2 and f.triage_status <> 'resolved')::integer
  )
  into v_summary
  from public.order_feedback f
  join public.orders o on o.id = f.order_id
  where (v_branch_scope is null or o.branch_id = v_branch_scope)
    and (v_order_type is null or o.order_type = v_order_type)
    and (p_date_from is null or f.submitted_at >= p_date_from)
    and (p_date_to is null or f.submitted_at <= p_date_to);

  if v_staff.role_code in ('administrator', 'accountant') then
    select coalesce(jsonb_agg(jsonb_build_object(
      'branchId', bc.branch_id,
      'branchName', bc.branch_name,
      'avgRating', bc.avg_rating,
      'totalCount', bc.total_count,
      'needsAttentionCount', bc.needs_attention_count,
      'aspectAvgs', jsonb_build_object(
        'foodQuality', bc.food_quality_avg,
        'speed', bc.speed_avg,
        'service', bc.service_avg
      )
    ) order by bc.branch_id asc), '[]'::jsonb)
    into v_branch_comparison
    from (
      select
        b.id as branch_id,
        b.name as branch_name,
        case when count(f.id) > 0 then round(avg(f.overall_rating)::numeric, 2) else null end as avg_rating,
        count(f.id)::integer as total_count,
        count(f.id) filter (where f.overall_rating <= 2 and f.triage_status <> 'resolved')::integer as needs_attention_count,
        case when count(f.food_quality_rating) > 0 then round(avg(f.food_quality_rating)::numeric, 2) else null end as food_quality_avg,
        case when count(f.speed_rating) > 0 then round(avg(f.speed_rating)::numeric, 2) else null end as speed_avg,
        case when count(f.service_rating) > 0 then round(avg(f.service_rating)::numeric, 2) else null end as service_avg
      from public.branches b
      left join public.orders o
        on o.branch_id = b.id
        and (v_order_type is null or o.order_type = v_order_type)
      left join public.order_feedback f
        on f.order_id = o.id
        and (p_date_from is null or f.submitted_at >= p_date_from)
        and (p_date_to is null or f.submitted_at <= p_date_to)
      where b.is_active = true
      group by b.id, b.name
    ) bc;
  end if;

  if v_staff.role_code = 'accountant' then
    return jsonb_build_object(
      'ok', true,
      'role', v_staff.role_code,
      'branchId', v_branch_scope,
      'summary', v_summary,
      'branchComparison', v_branch_comparison
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'productName', s.product_name,
    'likes', s.likes,
    'dislikes', s.dislikes,
    'totalMentions', s.total_mentions
  ) order by s.total_mentions desc, s.likes desc, s.product_name asc), '[]'::jsonb)
  into v_item_sentiment
  from (
    select
      oi.product_name,
      count(*) filter (where fi.sentiment = 'like')::integer as likes,
      count(*) filter (where fi.sentiment = 'dislike')::integer as dislikes,
      count(*)::integer as total_mentions
    from public.order_feedback_items fi
    join public.order_feedback f on f.id = fi.feedback_id
    join public.orders o on o.id = f.order_id
    join public.order_items oi on oi.id = fi.order_item_id
    where (v_branch_scope is null or o.branch_id = v_branch_scope)
      and fi.is_active = true
      and (v_order_type is null or o.order_type = v_order_type)
      and (p_date_from is null or f.submitted_at >= p_date_from)
      and (p_date_to is null or f.submitted_at <= p_date_to)
    group by oi.product_name
  ) s;

  select coalesce(jsonb_agg(na.entry order by na.overall_rating asc, na.submitted_at desc, na.id desc), '[]'::jsonb)
  into v_needs_attention
  from (
    select
      f.id,
      f.overall_rating,
      f.submitted_at,
      jsonb_build_object(
        'id', f.id,
        'orderId', f.order_id,
        'orderNumber', o.order_number,
        'branchId', o.branch_id,
        'orderType', o.order_type,
        'customerName', o.customer_name,
        'allowPublicDisplay', f.allow_public_display,
        'overallRating', f.overall_rating,
        'foodQualityRating', f.food_quality_rating,
        'speedRating', f.speed_rating,
        'serviceRating', f.service_rating,
        'wouldOrderAgain', f.would_order_again,
        'comment', f.comment,
        'followUpNote', f.follow_up_note,
        'triageStatus', f.triage_status,
        'submittedAt', f.submitted_at,
        'updatedAt', f.updated_at,
        'itemSentiments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'orderItemId', fi.order_item_id,
            'menuItemId', oi.menu_item_id,
            'productName', oi.product_name,
            'sentiment', fi.sentiment
          ) order by fi.id asc)
          from public.order_feedback_items fi
          join public.order_items oi on oi.id = fi.order_item_id
          where fi.feedback_id = f.id
            and fi.is_active = true
        ), '[]'::jsonb),
        'publicReply', (
          select jsonb_build_object(
            'id', r.id,
            'replyText', r.reply_text,
            'createdAt', r.created_at,
            'actorName', su.full_name
          )
          from public.order_feedback_responses r
          join public.staff_users su on su.id = r.actor_staff_id
          where r.feedback_id = f.id
            and r.response_type = 'public_reply'
          limit 1
        ),
        'responses', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', r.id,
            'responseType', r.response_type,
            'fromStatus', r.from_status,
            'toStatus', r.to_status,
            'replyText', r.reply_text,
            'createdAt', r.created_at,
            'actorStaffId', r.actor_staff_id,
            'actorName', su.full_name
          ) order by r.created_at asc, r.id asc)
          from public.order_feedback_responses r
          join public.staff_users su on su.id = r.actor_staff_id
          where r.feedback_id = f.id
        ), '[]'::jsonb)
      ) as entry
    from public.order_feedback f
    join public.orders o on o.id = f.order_id
    where (v_branch_scope is null or o.branch_id = v_branch_scope)
      and f.overall_rating <= 2
      and f.triage_status <> 'resolved'
    order by f.overall_rating asc, f.submitted_at desc, f.id desc
    limit 10
  ) na;

  select count(*)::integer
  into v_total_filtered
  from public.order_feedback f
  join public.orders o on o.id = f.order_id
  where (v_branch_scope is null or o.branch_id = v_branch_scope)
    and (p_rating is null or f.overall_rating = p_rating)
    and (v_order_type is null or o.order_type = v_order_type)
    and (v_triage_status is null or f.triage_status = v_triage_status)
    and (p_date_from is null or f.submitted_at >= p_date_from)
    and (p_date_to is null or f.submitted_at <= p_date_to);

  select coalesce(jsonb_agg(rows.entry order by rows.submitted_at desc, rows.id desc), '[]'::jsonb)
  into v_items
  from (
    select
      f.id,
      f.submitted_at,
      jsonb_build_object(
        'id', f.id,
        'orderId', f.order_id,
        'orderNumber', o.order_number,
        'branchId', o.branch_id,
        'orderType', o.order_type,
        'customerName', o.customer_name,
        'allowPublicDisplay', f.allow_public_display,
        'overallRating', f.overall_rating,
        'foodQualityRating', f.food_quality_rating,
        'speedRating', f.speed_rating,
        'serviceRating', f.service_rating,
        'wouldOrderAgain', f.would_order_again,
        'comment', f.comment,
        'followUpNote', f.follow_up_note,
        'triageStatus', f.triage_status,
        'submittedAt', f.submitted_at,
        'updatedAt', f.updated_at,
        'itemSentiments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'orderItemId', fi.order_item_id,
            'menuItemId', oi.menu_item_id,
            'productName', oi.product_name,
            'sentiment', fi.sentiment
          ) order by fi.id asc)
          from public.order_feedback_items fi
          join public.order_items oi on oi.id = fi.order_item_id
          where fi.feedback_id = f.id
            and fi.is_active = true
        ), '[]'::jsonb),
        'publicReply', (
          select jsonb_build_object(
            'id', r.id,
            'replyText', r.reply_text,
            'createdAt', r.created_at,
            'actorName', su.full_name
          )
          from public.order_feedback_responses r
          join public.staff_users su on su.id = r.actor_staff_id
          where r.feedback_id = f.id
            and r.response_type = 'public_reply'
          limit 1
        ),
        'responses', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', r.id,
            'responseType', r.response_type,
            'fromStatus', r.from_status,
            'toStatus', r.to_status,
            'replyText', r.reply_text,
            'createdAt', r.created_at,
            'actorStaffId', r.actor_staff_id,
            'actorName', su.full_name
          ) order by r.created_at asc, r.id asc)
          from public.order_feedback_responses r
          join public.staff_users su on su.id = r.actor_staff_id
          where r.feedback_id = f.id
        ), '[]'::jsonb)
      ) as entry
    from public.order_feedback f
    join public.orders o on o.id = f.order_id
    where (v_branch_scope is null or o.branch_id = v_branch_scope)
      and (p_rating is null or f.overall_rating = p_rating)
      and (v_order_type is null or o.order_type = v_order_type)
      and (v_triage_status is null or f.triage_status = v_triage_status)
      and (p_date_from is null or f.submitted_at >= p_date_from)
      and (p_date_to is null or f.submitted_at <= p_date_to)
    order by f.submitted_at desc, f.id desc
    limit v_limit
    offset v_offset
  ) rows;

  if v_staff.role_code = 'administrator' then
    return jsonb_build_object(
      'ok', true,
      'role', v_staff.role_code,
      'branchId', v_branch_scope,
      'summary', v_summary,
      'branchComparison', v_branch_comparison,
      'itemSentiment', v_item_sentiment,
      'needsAttention', v_needs_attention,
      'items', v_items,
      'totalFiltered', coalesce(v_total_filtered, 0)
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_staff.role_code,
    'branchId', v_branch_scope,
    'summary', v_summary,
    'itemSentiment', v_item_sentiment,
    'needsAttention', v_needs_attention,
    'items', v_items,
    'totalFiltered', coalesce(v_total_filtered, 0)
  );
end;
$$;

create or replace function public.staff_update_feedback_triage(
  p_feedback_id bigint,
  p_next_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.staff_users%rowtype;
  v_next text := lower(btrim(coalesce(p_next_status, '')));
  v_row record;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Staff sign-in is required.');
  end if;

  select * into v_staff
  from public.staff_users
  where id = v_uid
    and is_active = true
    and (locked_until is null or locked_until <= now())
  limit 1;

  if not found or v_staff.role_code not in ('administrator', 'branch_manager') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only administrators and branch managers can update feedback status.');
  end if;

  if v_next not in ('new', 'acknowledged', 'resolved') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Choose new, acknowledged, or resolved.');
  end if;

  select f.id, f.triage_status, o.branch_id, o.order_number
  into v_row
  from public.order_feedback f
  join public.orders o on o.id = f.order_id
  where f.id = p_feedback_id
  for update of f;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Feedback entry not found.');
  end if;

  if v_staff.role_code = 'branch_manager' and v_row.branch_id <> v_staff.branch_id then
    return jsonb_build_object('ok', false, 'reason', 'branch-forbidden', 'message', 'You can only update feedback for your assigned branch.');
  end if;

  update public.order_feedback
  set triage_status = v_next
  where id = v_row.id;

  insert into public.order_feedback_responses (
    feedback_id,
    actor_staff_id,
    response_type,
    from_status,
    to_status
  ) values (
    v_row.id,
    v_staff.id,
    'status_change',
    v_row.triage_status,
    v_next
  );

  return jsonb_build_object(
    'ok', true,
    'feedbackId', v_row.id,
    'branchId', v_row.branch_id,
    'orderNumber', v_row.order_number,
    'fromStatus', v_row.triage_status,
    'toStatus', v_next
  );
end;
$$;

create or replace function public.staff_reply_to_feedback(
  p_feedback_id bigint,
  p_reply_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.staff_users%rowtype;
  v_clean text;
  v_row record;
  v_reply_id bigint;
  v_reply_at timestamptz;
  v_next_status text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Staff sign-in is required.');
  end if;

  select * into v_staff
  from public.staff_users
  where id = v_uid
    and is_active = true
    and (locked_until is null or locked_until <= now())
  limit 1;

  if not found or v_staff.role_code not in ('administrator', 'branch_manager') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only administrators and branch managers can reply to feedback.');
  end if;

  v_clean := nullif(regexp_replace(btrim(regexp_replace(coalesce(p_reply_text, ''), '<[^>]*>', '', 'g')), '\s+', ' ', 'g'), '');
  if v_clean is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Enter a reply before sending.');
  end if;

  if char_length(v_clean) > 500 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Reply must be 500 characters or fewer.');
  end if;

  select f.id, f.triage_status, o.branch_id, o.order_number
  into v_row
  from public.order_feedback f
  join public.orders o on o.id = f.order_id
  where f.id = p_feedback_id
  for update of f;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Feedback entry not found.');
  end if;

  if v_staff.role_code = 'branch_manager' and v_row.branch_id <> v_staff.branch_id then
    return jsonb_build_object('ok', false, 'reason', 'branch-forbidden', 'message', 'You can only reply to feedback for your assigned branch.');
  end if;

  if exists (
    select 1
    from public.order_feedback_responses r
    where r.feedback_id = v_row.id
      and r.response_type = 'public_reply'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'already-replied', 'message', 'A public reply has already been posted for this feedback.');
  end if;

  insert into public.order_feedback_responses (
    feedback_id,
    actor_staff_id,
    response_type,
    reply_text
  ) values (
    v_row.id,
    v_staff.id,
    'public_reply',
    v_clean
  )
  returning id, created_at into v_reply_id, v_reply_at;

  v_next_status := v_row.triage_status;
  if v_row.triage_status = 'new' then
    v_next_status := 'acknowledged';
    update public.order_feedback
    set triage_status = 'acknowledged'
    where id = v_row.id;

    insert into public.order_feedback_responses (
      feedback_id,
      actor_staff_id,
      response_type,
      from_status,
      to_status
    ) values (
      v_row.id,
      v_staff.id,
      'status_change',
      'new',
      'acknowledged'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'feedbackId', v_row.id,
    'branchId', v_row.branch_id,
    'orderNumber', v_row.order_number,
    'triageStatus', v_next_status,
    'reply', jsonb_build_object(
      'id', v_reply_id,
      'replyText', v_clean,
      'createdAt', v_reply_at,
      'actorName', v_staff.full_name
    )
  );
end;
$$;

revoke all on function public.customer_submit_or_edit_feedback(text, smallint, smallint, smallint, smallint, boolean, text, text, boolean, jsonb) from public;
revoke all on function public.customer_get_order_feedback(text) from public;
revoke all on function public.customer_list_feedback_status() from public;
revoke all on function public.staff_get_feedback_dashboard(text, smallint, text, text, timestamptz, timestamptz, integer, integer) from public;
revoke all on function public.staff_update_feedback_triage(bigint, text) from public;
revoke all on function public.staff_reply_to_feedback(bigint, text) from public;

grant execute on function public.customer_submit_or_edit_feedback(text, smallint, smallint, smallint, smallint, boolean, text, text, boolean, jsonb) to authenticated;
grant execute on function public.customer_get_order_feedback(text) to authenticated;
grant execute on function public.customer_list_feedback_status() to authenticated;
grant execute on function public.staff_get_feedback_dashboard(text, smallint, text, text, timestamptz, timestamptz, integer, integer) to authenticated;
grant execute on function public.staff_update_feedback_triage(bigint, text) to authenticated;
grant execute on function public.staff_reply_to_feedback(bigint, text) to authenticated;
