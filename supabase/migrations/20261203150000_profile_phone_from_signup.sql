-- The phone a patient types when signing up with email is saved with the sign-in
-- (raw_user_meta_data.phone), but the new-user step copied only the OTP phone
-- (auth.users.phone, empty for email sign-ups) into the profile. So profiles had no
-- phone: Admin's Users page showed N/A and "book for myself" couldn't fill it in.
--
-- Now the profile gets the OTP phone, or else the typed one, tidied the way the app's
-- profile screen expects: digits only, and a 91 in front of a 12-digit number dropped.
-- Everything else in handle_new_user is as it was.

CREATE OR REPLACE FUNCTION public.profile_phone(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN d = '' THEN NULL
    WHEN length(d) = 12 AND d LIKE '91%' THEN right(d, 10)
    ELSE left(d, 20)
  END
  FROM (SELECT regexp_replace(coalesce(raw, ''), '\D', '', 'g') AS d) s;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_full_name TEXT;
  v_phone TEXT;
  v_email TEXT;
BEGIN
  v_full_name := COALESCE(
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'name'
  );

  IF v_full_name IS NOT NULL AND LENGTH(v_full_name) > 100 THEN
    v_full_name := LEFT(v_full_name, 100);
  END IF;

  v_phone := public.profile_phone(COALESCE(NULLIF(NEW.phone, ''), NEW.raw_user_meta_data ->> 'phone'));

  v_email := NEW.email;
  IF v_email IS NOT NULL AND LENGTH(v_email) > 255 THEN
    v_email := LEFT(v_email, 255);
  END IF;

  INSERT INTO public.profiles (id, full_name, email, phone)
  VALUES (
    NEW.id,
    v_full_name,
    v_email,
    v_phone
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Once: patients who already signed up get the phone they typed, where their profile
-- has none. A phone they set themselves in the app is never replaced.
UPDATE public.profiles p
SET phone = public.profile_phone(COALESCE(NULLIF(u.phone, ''), u.raw_user_meta_data ->> 'phone'))
FROM auth.users u
WHERE u.id = p.id
  AND coalesce(p.phone, '') = ''
  AND public.profile_phone(COALESCE(NULLIF(u.phone, ''), u.raw_user_meta_data ->> 'phone')) IS NOT NULL;
