ALTER TABLE public.resellers
 ADD COLUMN pin_session_version integer NOT NULL DEFAULT 0;

CREATE TABLE public.reseller_pin_resets (
 reseller_id uuid PRIMARY KEY REFERENCES public.resellers(id) ON DELETE CASCADE,
 phone text NOT NULL,
 token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
 expires_at timestamptz NOT NULL
);

ALTER TABLE public.reseller_pin_resets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reseller_pin_resets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reseller_pin_resets TO service_role;

CREATE FUNCTION public.issue_reseller_pin_reset(
 p_reseller_id uuid,
 p_phone text,
 p_token_hash text
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
 expiration timestamptz;
BEGIN
 -- Issuing a link and changing a PIN take the account lock in the same order.
 PERFORM 1
 FROM public.resellers
 WHERE id = p_reseller_id AND status = 'active' AND phone = p_phone
 FOR NO KEY UPDATE;

 IF NOT FOUND THEN
  RETURN NULL;
 END IF;

 expiration := clock_timestamp() + interval '30 minutes';

 INSERT INTO public.reseller_pin_resets (reseller_id, phone, token_hash, expires_at)
 VALUES (p_reseller_id, p_phone, p_token_hash, expiration)
 ON CONFLICT (reseller_id) DO UPDATE
 SET phone = EXCLUDED.phone,
     token_hash = EXCLUDED.token_hash,
     expires_at = EXCLUDED.expires_at;

 RETURN expiration;
END;
$$;

CREATE FUNCTION public.set_reseller_pin(
 p_reseller_id uuid,
 p_pin_hash text,
 p_token_hash text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
 changed_ref_code text;
BEGIN
 PERFORM 1 FROM public.resellers WHERE id = p_reseller_id FOR NO KEY UPDATE;

 -- A null token is reserved for the authenticated Super Admin's manual reset.
 UPDATE public.resellers AS r
 SET pin = p_pin_hash,
     pin_session_version = r.pin_session_version + 1
 WHERE r.id = p_reseller_id
   AND (
    p_token_hash IS NULL OR (
     r.status = 'active' AND EXISTS (
      SELECT 1 FROM public.reseller_pin_resets AS link
      WHERE link.reseller_id = r.id
        AND link.phone = r.phone
        AND link.token_hash = p_token_hash
        AND link.expires_at > clock_timestamp()
     )
    )
   )
 RETURNING r.ref_code INTO changed_ref_code;

 IF NOT FOUND THEN
  RETURN false;
 END IF;

 DELETE FROM public.reseller_pin_resets WHERE reseller_id = p_reseller_id;
 DELETE FROM public.reseller_login_attempts WHERE ref_code = changed_ref_code;
 RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_reseller_pin_reset(uuid, text, text),
 public.set_reseller_pin(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_reseller_pin_reset(uuid, text, text),
 public.set_reseller_pin(uuid, text, text) TO service_role;
