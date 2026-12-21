begin;
alter table public.manager_sms_connections add column last_webhook_attempt_at timestamptz;
alter table public.manager_sms_connections add column last_webhook_error text check(last_webhook_error is null or last_webhook_error='SIGNATURE_OR_TIME_INVALID');
alter table public.manager_sms_connections add column signing_key_updated_at timestamptz;
create function public.manager_sms_update_signing_key(p_owner uuid,p_connection uuid,p_signing_key text)
returns void language plpgsql security invoker set search_path='' as $$
declare sid uuid; credentials jsonb;
begin
 if p_signing_key is null or length(p_signing_key)<8 or length(p_signing_key)>500 then raise exception 'SMS_INVALID_SIGNING_KEY'; end if;
 select c.credential_ref,v.decrypted_secret::jsonb into sid,credentials
 from public.manager_sms_connections c join vault.decrypted_secrets v on v.id=c.credential_ref
 where c.owner_id=p_owner and c.id=p_connection and c.enabled for update of c;
 if sid is null then raise exception 'SMS_CONNECTION_NOT_FOUND'; end if;
 perform vault.update_secret(sid,jsonb_set(credentials,'{signingKey}',to_jsonb(p_signing_key))::text);
 update public.manager_sms_connections set last_webhook_at=null,last_webhook_error=null,signing_key_updated_at=now() where owner_id=p_owner and id=p_connection;
end $$;
revoke all on function public.manager_sms_update_signing_key(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.manager_sms_update_signing_key(uuid,uuid,text) to service_role;
commit;
