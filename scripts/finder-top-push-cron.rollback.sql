-- Remove only the TOP delivery trigger; subscriptions and delivery history stay intact.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname='finder-top-push-delivery';
