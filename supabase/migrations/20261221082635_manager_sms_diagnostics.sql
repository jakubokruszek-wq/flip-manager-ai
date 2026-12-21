begin;
alter table public.manager_sms_messages add column failure_code text check(failure_code is null or failure_code in ('SMS_PERMISSION','EXPIRED','SIM_UNAVAILABLE','NO_SERVICE','DEVICE_FAILURE','GATEWAY_REJECTED'));
alter table public.manager_sms_messages add column status_checked_at timestamptz;
alter table public.manager_sms_connections add column last_webhook_at timestamptz;
create index manager_sms_status_refresh_idx on public.manager_sms_messages(owner_id,connection_id,status_checked_at) where direction='out' and status in ('submitting','unknown','queued','sent','failed');
commit;
