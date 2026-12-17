-- ============================================================================
-- Migration 025: Per-User UI Preferences (Language, Theme, Accent)
-- Each user stores their own appearance & language preferences on their
-- public.profiles row so preferences never leak or overwrite other users.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ui_preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.save_my_ui_preferences(p_preferences JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_theme TEXT;
  v_accent TEXT;
  v_lang TEXT;
  v_updated_at TEXT;
  v_clean JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentification requise pour enregistrer vos préférences.';
  END IF;

  v_theme := LOWER(COALESCE(p_preferences->>'theme', 'dark'));
  IF v_theme NOT IN ('dark', 'light') THEN
    v_theme := 'dark';
  END IF;

  v_accent := LOWER(COALESCE(p_preferences->>'accent', 'violet'));
  IF v_accent NOT IN ('violet', 'emerald', 'amber', 'blue', 'rose', 'indigo') THEN
    v_accent := 'violet';
  END IF;

  v_lang := LOWER(COALESCE(p_preferences->>'lang', 'fr'));
  IF v_lang NOT IN ('fr', 'en', 'ar', 'es', 'it') THEN
    v_lang := 'fr';
  END IF;

  v_updated_at := COALESCE(NULLIF(BTRIM(p_preferences->>'updatedAt'), ''), TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));

  v_clean := jsonb_build_object(
    'theme', v_theme,
    'accent', v_accent,
    'lang', v_lang,
    'updatedAt', v_updated_at
  );

  UPDATE public.profiles
  SET ui_preferences = v_clean,
      updated_at = NOW()
  WHERE auth_user_id = v_uid
    AND is_active = TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profil utilisateur actif introuvable.';
  END IF;

  RETURN v_clean;
END;
$$;

REVOKE ALL ON FUNCTION public.save_my_ui_preferences(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_my_ui_preferences(JSONB) TO authenticated;
