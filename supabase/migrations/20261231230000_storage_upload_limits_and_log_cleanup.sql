-- Keep the jobs inside the Supabase Free and Cloudflare R2 limits (#1511).
--
-- WHAT CHANGES
--   storage_upload_usage         one row per store and UTC day: files and bytes sent to that store.
--   reserve_storage_upload(...)  counts one upload, or refuses it when it would pass a limit.
--   release_storage_upload(...)  gives a reservation back when the upload failed.
--   purge_operational_logs()     daily clean-up of two tables that grow with every scheduled run.
--
-- WHY
--   #1500 uploaded about 28,000 files a day until Supabase blocked both projects. The limits are
--   chosen in src/lib/storage/upload-limits.ts; this only enforces them.
--
-- Rows of storage_upload_usage are kept: the sum of the `r2` rows is how scripts/quota-watch.mjs
-- knows how much email data the R2 bucket can hold (it ignores deletions, so it is an upper bound).
--
-- ACCESS: service role only. RLS is on with no policy, and the functions are not callable by
-- anon or authenticated.
--
-- ROLLBACK
--   DROP FUNCTION public.purge_operational_logs();
--   DROP FUNCTION public.release_storage_upload(text, bigint);
--   DROP FUNCTION public.reserve_storage_upload(text, bigint, integer, bigint, bigint);
--   DROP TABLE public.storage_upload_usage;
--   Roll the app back first: uploads are refused while the functions are missing.

BEGIN;

CREATE TABLE public.storage_upload_usage (
    store text    NOT NULL CHECK (store IN ('supabase', 'r2')),
    day   date    NOT NULL,
    files integer NOT NULL DEFAULT 0 CHECK (files >= 0),
    bytes bigint  NOT NULL DEFAULT 0 CHECK (bytes >= 0),
    PRIMARY KEY (store, day)
);

COMMENT ON TABLE public.storage_upload_usage IS
    'Files and bytes uploaded per store and UTC day, for the upload limits (#1511). Service role only.';

ALTER TABLE public.storage_upload_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storage_upload_usage FROM PUBLIC, anon, authenticated;

-- Returns 'ok' (counted), 'daily' or 'total' (refused, nothing counted).
-- p_max_total_bytes applies to Supabase only: the database cannot see what an R2 bucket holds.
CREATE FUNCTION public.reserve_storage_upload(
    p_store text,
    p_bytes bigint,
    p_max_daily_files integer,
    p_max_daily_bytes bigint,
    p_max_total_bytes bigint DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_day date := (now() AT TIME ZONE 'utc')::date;
BEGIN
    IF p_bytes IS NULL OR p_bytes < 0 THEN
        RAISE EXCEPTION 'p_bytes must not be negative';
    END IF;

    INSERT INTO public.storage_upload_usage (store, day) VALUES (p_store, v_day)
    ON CONFLICT (store, day) DO NOTHING;

    -- The row lock makes concurrent uploads count one after the other.
    UPDATE public.storage_upload_usage
       SET files = files + 1, bytes = bytes + p_bytes
     WHERE store = p_store AND day = v_day
       AND files + 1 <= p_max_daily_files
       AND bytes + p_bytes <= p_max_daily_bytes;
    IF NOT FOUND THEN
        RETURN 'daily';
    END IF;

    IF p_store = 'supabase' AND p_max_total_bytes IS NOT NULL AND p_bytes + (
        SELECT coalesce(sum((o.metadata ->> 'size')::bigint), 0) FROM storage.objects o
    ) > p_max_total_bytes THEN
        UPDATE public.storage_upload_usage
           SET files = files - 1, bytes = bytes - p_bytes
         WHERE store = p_store AND day = v_day;
        RETURN 'total';
    END IF;

    RETURN 'ok';
END;
$$;

CREATE FUNCTION public.release_storage_upload(p_store text, p_bytes bigint) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE public.storage_upload_usage
       SET files = greatest(files - 1, 0), bytes = greatest(bytes - p_bytes, 0)
     WHERE store = p_store AND day = (now() AT TIME ZONE 'utc')::date;
$$;

-- system_action_log: 90 days, the age the manual Prune Data button already uses.
-- email_imports: a scheduled run that found no new email, after 30 days. A run that any email,
-- transaction or payment points to is always kept.
CREATE FUNCTION public.purge_operational_logs() RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_logs    bigint;
    v_imports bigint;
BEGIN
    DELETE FROM public.system_action_log WHERE occurred_at < now() - interval '90 days';
    GET DIAGNOSTICS v_logs = ROW_COUNT;

    DELETE FROM public.email_imports i
     WHERE i.trigger_type = 'cron'
       AND i.emails_fetched = 0
       AND i.created_at < now() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM public.email_messages m WHERE m.email_import_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM public.email_transactions t WHERE t.email_import_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM public.payment_records p WHERE p.email_import_id = i.id);
    GET DIAGNOSTICS v_imports = ROW_COUNT;

    RETURN jsonb_build_object('systemActionLogs', v_logs, 'emptyEmailImports', v_imports);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_storage_upload(text, bigint, integer, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_storage_upload(text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_operational_logs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_storage_upload(text, bigint, integer, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_storage_upload(text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_operational_logs() TO service_role;

COMMIT;
