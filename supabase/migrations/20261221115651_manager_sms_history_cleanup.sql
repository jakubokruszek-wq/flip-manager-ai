begin;
alter table public.manager_sms_messages add column hidden_at timestamptz;
create index manager_sms_visible_thread_idx on public.manager_sms_messages(owner_id,thread_id,created_at) where hidden_at is null;
commit;
