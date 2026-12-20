-- Read-only verification; no credentials or HTTP request headers are returned.
SELECT jobid,jobname,schedule,active FROM cron.job WHERE jobname='finder-top-push-delivery';
SELECT d.status,d.start_time,d.end_time FROM cron.job_run_details d JOIN cron.job j USING(jobid)
 WHERE j.jobname='finder-top-push-delivery' ORDER BY d.start_time DESC LIMIT 10;
