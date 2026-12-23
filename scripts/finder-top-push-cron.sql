-- Configure after the production TOP endpoint and its dedicated credential are deployed.
-- The value is provisioned separately into Vault and Vercel; never embed it here.
-- The lightweight minute tick processes only due devices. Normal scans remain
-- five minutes apart; a device with remaining TOP candidates is due after two.
-- This changes only the dedicated TOP delivery job. GitHub remains a fallback.
BEGIN;
DO $configure$
DECLARE before_jobs text; after_jobs text;
BEGIN
 IF (SELECT count(*) FROM pg_extension WHERE extname IN ('pg_cron','pg_net','supabase_vault')) <> 3 THEN
  RAISE EXCEPTION 'TOP delivery requires existing pg_cron, pg_net and Vault';
 END IF;
 IF (SELECT count(*) FROM vault.secrets WHERE name='finder_top_push_cron_secret') <> 1 THEN
  RAISE EXCEPTION 'Provision the dedicated Finder TOP credential first';
 END IF;
 SELECT string_agg(jobid||':'||jobname||':'||schedule||':'||md5(command)||':'||active,',' ORDER BY jobid)
 INTO before_jobs FROM cron.job WHERE jobname<>'finder-top-push-delivery';
 PERFORM cron.schedule('finder-top-push-delivery','* * * * *',$job$
  SELECT net.http_post(
    url := 'https://flip-manager-ai.vercel.app/api/jobs/finder-top-push',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='finder_top_push_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
 $job$);
 SELECT string_agg(jobid||':'||jobname||':'||schedule||':'||md5(command)||':'||active,',' ORDER BY jobid)
 INTO after_jobs FROM cron.job WHERE jobname<>'finder-top-push-delivery';
 IF before_jobs IS DISTINCT FROM after_jobs THEN RAISE EXCEPTION 'An unrelated cron changed; rolled back'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='finder-top-push-delivery' AND active AND schedule='* * * * *') THEN
  RAISE EXCEPTION 'TOP delivery cron was not enabled';
 END IF;
END $configure$;
COMMIT;
